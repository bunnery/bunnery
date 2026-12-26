/**
 * Remote runners: `jobs.remoteRunner()` against a real `createRemoteExecutor({ runs })`
 * over `http` (a `Bun.serve` on port 0) and over the in-memory session pair.
 * The runner keeps the schedule, the history and stop and kill; the run
 * itself happens in the executor's `runs` handler.
 */

import type { LogEvent } from "@bunnery/common";
import type {
  DuplexSession,
  TransportCapabilities,
} from "../../lib/provider/index";
import type { RemoteExecutor, RemoteRunHandler } from "../../lib/remote";
import type { SessionPair } from "../helpers/sessionPair";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import type { BunRunner } from "../../lib/index";
import {
  BunJobs,
  ConfigError,
  MemoryDriver,
  RemoteMessageTooLargeError,
} from "../../lib/index";
import { defineComputeProvider } from "../../lib/provider/index";
import { createRemoteExecutor } from "../../lib/remote";
import { serveWebSocket } from "../../lib/remote/serve";
import { testNamespace, waitFor } from "../helpers";
import {
  invoke,
  job,
  read,
  SECRET,
  signedGet,
  signedPost,
} from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

const open: { jobs: BunJobs[]; servers: ReturnType<typeof Bun.serve>[] } = {
  jobs: [],
  servers: [],
};

afterEach(async () => {
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  await Promise.all(open.servers.map((server) => server.stop(true)));
  open.jobs = [];
  open.servers = [];
});

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rrun"),
    driver: new MemoryDriver(),
    logger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/** What the proxy in front of the executor may do with a request instead of passing it on. */
type Answer = (op: string | undefined) => Response | undefined;

/** The executor behind a proxy that records each op and may answer first. */
function served(executor: RemoteExecutor) {
  const ops: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let answer: Answer | undefined;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      let op: string | undefined;
      if (request.method === "POST") {
        const body = (await request.clone().json()) as Record<string, unknown>;
        op = typeof body.op === "string" ? body.op : undefined;
        bodies.push(body);
      }
      ops.push(op ?? request.method);
      return answer?.(op) ?? (await executor(request));
    },
  });
  open.servers.push(server);
  return {
    url: `http://127.0.0.1:${server.port}/jobs`,
    ops,
    bodies,
    setAnswer: (next: Answer | undefined) => {
      answer = next;
    },
  };
}

/** The runner's last run once it has finished. */
async function finished(runner: BunRunner<any, any>, runId: string) {
  await waitFor(
    async () =>
      (await runner.history(5)).some(
        (run) => run.runId === runId && run.status !== "running",
      ),
    {
      timeout: 8_000,
      message: async () =>
        `run ${runId} never finished: ${JSON.stringify(await runner.history(5))}`,
    },
  );
  const run = (await runner.history(5)).find((entry) => entry.runId === runId);
  if (run === undefined) {
    throw new Error(`run ${runId} is gone`);
  }
  return run;
}

/** Starts a run and returns its id. */
async function trigger(runner: BunRunner<any, any>, args?: unknown) {
  const outcome = await runner.trigger(
    args === undefined ? undefined : { args },
  );
  if (outcome.outcome !== "started") {
    throw new Error(`the run did not start: ${JSON.stringify(outcome)}`);
  }
  return outcome.runId;
}

describe("a remote runner over http", () => {
  it("runs on the executor's runs handler, with the run's context, and records mode remote", async () => {
    const seen: Record<string, unknown>[] = [];
    const executor = createRemoteExecutor({
      secret: SECRET,
      name: "reports",
      runs: {
        "nightly-report": async (ctx) => {
          seen.push({
            runId: ctx.runId,
            runnerId: ctx.runnerId,
            runnerName: ctx.runnerName,
            source: ctx.source,
            args: ctx.args,
            attempt: ctx.attempt,
            deadline: ctx.deadline,
            startedAt: ctx.startedAt,
          });
          await ctx.progress(50);
          await ctx.log("half way");
          return { rows: 3 };
        },
      },
    });
    const server = served(executor);
    const jobs = context();
    const runner = jobs.remoteRunner(
      "nightly-report",
      { url: server.url, secret: SECRET },
      { name: "Nightly report", timeout: 20_000 },
    );
    const progress: unknown[] = [];
    runner.on("progress", (_record, value) => progress.push(value));
    await runner.start();

    const runId = await trigger(runner, { day: "2026-12-25" });
    const run = await finished(runner, runId);

    expect(run.status).toBe("success");
    expect(run.mode).toBe("remote");
    expect(run.result).toEqual({ rows: 3 });
    expect(progress).toEqual([50]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      runId,
      runnerId: "nightly-report",
      runnerName: "Nightly report",
      source: "manual",
      args: { day: "2026-12-25" },
      attempt: 1,
    });
    expect(seen[0].deadline).toBe((seen[0].startedAt as number) + 20_000);

    const invoke = server.bodies.find(
      (body) => body.op === "invoke" && body.kind === "run",
    );
    expect(invoke?.kind).toBe("run");
    expect(invoke?.queue).toBe("nightly-report");
    expect(invoke?.run).toMatchObject({
      runnerName: "Nightly report",
      source: "manual",
    });
    expect((invoke?.jobs as unknown[]).length).toBe(1);

    const info = await runner.info();
    expect(info.executionMode).toBe("remote");
    expect(info.file).toBe("");
    expect(info.remote?.names).toEqual(["nightly-report"]);
    // Streamed by default: the executor advertises it.
    expect(info.remote?.binding).toBe("http-stream");
    expect(info.endpoint).toBe(new URL(server.url).origin);

    const shared = await (
      await jobs.runners.controller("nightly-report")
    ).info();
    expect(shared.executionMode).toBe("remote");
    expect(shared.file).toBeUndefined();
    expect(shared.remote?.names).toEqual(["nightly-report"]);
    expect(shared.endpoint).toBe(new URL(server.url).origin);
  });

  it("advertises run and its runner ids only when it has runs", async () => {
    const withRuns = createRemoteExecutor({
      secret: SECRET,
      runs: { a: async () => 1, b: async () => 2 },
    });
    const without = createRemoteExecutor({
      secret: SECRET,
      handlers: { echo: async () => 1 },
    });
    const one = await (
      await withRuns(await signedGet("http://127.0.0.1/jobs"))
    ).text();
    const two = await (
      await without(await signedGet("http://127.0.0.1/jobs"))
    ).text();
    expect(one).toContain('"run":"v1"');
    expect(one).toContain('"runners":["a","b"]');
    expect(two).not.toContain('"run":"v1"');
    expect(two).not.toContain('"runners"');
  });

  it("fails a run with HandlerNotFoundError on an executor without run, or without the runner", async () => {
    const jobs = context();
    const plain = served(
      createRemoteExecutor({
        secret: SECRET,
        handlers: { "nightly-report": async () => "a job, not a run" },
      }),
    );
    const other = served(
      createRemoteExecutor({
        secret: SECRET,
        runs: { "weekly-report": async () => "another runner" },
      }),
    );
    const first = jobs.remoteRunner("nightly-report", {
      url: plain.url,
      secret: SECRET,
    });
    const second = jobs.remoteRunner("hourly-report", {
      url: other.url,
      secret: SECRET,
    });
    await first.start();
    await second.start();

    const a = await finished(first, await trigger(first));
    const b = await finished(second, await trigger(second));
    expect(a.status).toBe("failed");
    expect(a.error?.name).toBe("HandlerNotFoundError");
    expect(a.error?.message).toContain('does not advertise "run"');
    expect(b.status).toBe("failed");
    expect(b.error?.name).toBe("HandlerNotFoundError");
    expect(b.error?.message).toContain(
      'no run handler for runner "hourly-report"',
    );
    // Neither executor was sent the run (an invoke there is the canary).
    expect(plain.bodies.filter((body) => body.kind === "run")).toHaveLength(0);
    expect(other.bodies.filter((body) => body.kind === "run")).toHaveLength(0);
  });

  it("fails a run at once, in the history, when the executor is unreachable", async () => {
    const jobs = context();
    // A port nothing listens on.
    const probe = Bun.serve({ port: 0, fetch: () => new Response("") });
    const url = `http://127.0.0.1:${probe.port}/jobs`;
    await probe.stop(true);
    const runner = jobs.remoteRunner("nightly-report", {
      url,
      secret: SECRET,
      transportRetry: { attempts: 1 },
    } as never);
    await runner.start();

    const started = Date.now();
    const run = await finished(runner, await trigger(runner));
    expect(run.status).toBe("failed");
    expect(run.error?.name).toBe("RemoteEndpointError");
    expect(run.error?.message).toContain("the run was not sent");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("fails a run at once when the executor says it is not ready", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: { "nightly-report": async () => "ran" },
      health: {
        check: () => [{ id: "db", status: "fail", detail: "no database" }],
      },
    });
    const server = served(executor);
    const jobs = context();
    const runner = jobs.remoteRunner("nightly-report", {
      url: server.url,
      secret: SECRET,
      health: { canary: false },
    });
    await runner.start();

    const run = await finished(runner, await trigger(runner));
    expect(run.status).toBe("failed");
    expect(run.error?.name).toBe("RemoteEndpointError");
    expect(run.error?.message).toContain("is not ready");
    expect(server.bodies.filter((body) => body.kind === "run")).toHaveLength(0);
  });

  it("the control: a ready executor runs it", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: { "nightly-report": async () => "ran" },
      health: { check: () => [{ id: "db", status: "pass" }] },
    });
    const server = served(executor);
    const jobs = context();
    const runner = jobs.remoteRunner("nightly-report", {
      url: server.url,
      secret: SECRET,
      health: { canary: false },
    });
    await runner.start();
    const run = await finished(runner, await trigger(runner));
    expect(run.status).toBe("success");
    expect(server.ops).toContain("health");
  });

  it("times a run out: the executor is asked to stop it, and answers", async () => {
    let aborted = false;
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: {
        "nightly-report": async (ctx) =>
          await new Promise((_resolve, reject) => {
            ctx.signal.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("stopped"));
            });
          }),
      },
    });
    const server = served(executor);
    const jobs = context();
    const runner = jobs.remoteRunner(
      "nightly-report",
      { url: server.url, secret: SECRET },
      { timeout: 1_000, closeTimeout: 2_000 },
    );
    await runner.start();
    const run = await finished(runner, await trigger(runner));
    expect(run.status).toBe("timeout");
    expect(run.error?.name).toBe("JobTimeoutError");
    expect(run.detached).toBeUndefined();
    await waitFor(() => aborted, {
      message: () => `ops ${JSON.stringify(server.ops)} ${JSON.stringify(run)}`,
    });
  });

  it("gives a run up as detached when the executor never answers the cancel", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: {
        "nightly-report": async () => await Bun.sleep(3_000).then(() => "late"),
      },
      maxDurationMs: 10_000,
    });
    const server = served(executor);
    // The cancel is swallowed on the way, so the executor runs on.
    server.setAnswer((op) =>
      op === "cancel" ? new Response("", { status: 502 }) : undefined,
    );
    const jobs = context();
    const runner = jobs.remoteRunner(
      "nightly-report",
      { url: server.url, secret: SECRET },
      { timeout: 1_000, closeTimeout: 200 },
    );
    await runner.start();
    const started = Date.now();
    const run = await finished(runner, await trigger(runner));
    expect(run.status).toBe("timeout");
    expect(run.detached).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_800);
    expect(server.ops).toContain("cancel");
  });

  it("kills a run: the executor is asked to stop it", async () => {
    let aborted = false;
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: {
        "nightly-report": async (ctx) =>
          await new Promise((_resolve, reject) => {
            ctx.signal.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("stopped"));
            });
          }),
      },
    });
    const server = served(executor);
    const jobs = context();
    const runner = jobs.remoteRunner("nightly-report", {
      url: server.url,
      secret: SECRET,
    });
    await runner.start();
    const runId = await trigger(runner);
    await waitFor(() => server.bodies.some((body) => body.kind === "run"));
    await Bun.sleep(50);
    await runner.kill(runId, { reason: "operator" });
    const run = await finished(runner, runId);
    expect(run.status).toBe("killed");
    expect(run.error?.name).toBe("RunKilledError");
    expect(server.ops).toContain("cancel");
    await waitFor(() => aborted);
  });

  it.each(["http", "http-stream"] as const)(
    "send() returns false over %s, with one warning per runner",
    async (binding) => {
      const executor = createRemoteExecutor({
        secret: SECRET,
        runs: {
          "nightly-report": async (ctx) => {
            ctx.onMessage(() => {});
            await Bun.sleep(300);
            return ctx.send("from the run");
          },
        },
      });
      const server = served(executor);
      const { logger, events } = createTestLogger();
      const jobs = context(logger);
      const runner = jobs.remoteRunner("nightly-report", {
        url: server.url,
        secret: SECRET,
        binding,
      });
      await runner.start();
      const runId = await trigger(runner);
      await waitFor(() => server.bodies.some((body) => body.kind === "run"));
      expect(runner.send("one", runId)).toBe(false);
      expect(runner.send("two", runId)).toBe(false);
      const run = await finished(runner, runId);
      // The run's own send() reached no session either.
      expect(run.result).toBe(false);
      const warnings = events.filter(
        (event: LogEvent) =>
          event.level === "warn" && event.message.includes("runner.send()"),
      );
      expect(warnings).toHaveLength(1);
    },
  );
});

const CAPABILITIES: TransportCapabilities = {
  binding: "memory-session",
  shape: "session",
  direction: "forward",
  streaming: true,
  duplex: true,
  ordered: true,
  reliable: true,
  flowControl: false,
  maxFrameBytes: 64_000,
  maxMessageBytes: 1_000_000,
  encoding: "text",
  confidential: true,
  resumable: false,
  maxDurationMs: 60_000,
};

/** A provider whose facet opens in-memory sessions to `executor`. */
function memorySessions(executor: RemoteExecutor) {
  const pairs: SessionPair[] = [];
  const make = defineComputeProvider<{ region: string }>({
    name: "@acme/bun-jobs-provider-memory-session",
    version: "1.0.0",
    kind: "memory-session",
    apiVersion: { core: "0.1", execute: "0.2" },
    execute: () => ({
      capabilities: CAPABILITIES,
      open: async (): Promise<DuplexSession> => {
        const pair = sessionPair(`memory-${pairs.length + 1}`);
        pairs.push(pair);
        executor.acceptSession(pair.executor);
        return pair.gateway;
      },
    }),
  });
  return { provider: make({ region: "local" }), pairs };
}

describe("a remote runner over a session", () => {
  /** An executor whose run echoes each message back, in order, until "end". */
  function echoing() {
    const heard: unknown[] = [];
    const handler: RemoteRunHandler = async (ctx) =>
      await new Promise((resolve) => {
        ctx.onMessage((data) => {
          heard.push(data);
          if (data === "end") {
            resolve(heard.length);
            return;
          }
          ctx.send({ echo: data });
        });
        ctx.send("ready");
      });
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: { chat: handler },
    });
    return { executor, heard };
  }

  it("carries messages both ways, in order, including those sent before the run reached its session", async () => {
    const { executor, heard } = echoing();
    const { provider } = memorySessions(executor);
    const jobs = context();
    const runner = jobs.remoteRunner("chat", {
      provider,
      url: "https://sessions.invalid/chat",
      secret: SECRET,
      health: { canary: false },
    } as never);
    const received: unknown[] = [];
    runner.on("message", (_record, data) => received.push(data));
    await runner.start();

    const runId = await trigger(runner);
    // Sent at once: kept until the invoke is out, then sent after it.
    expect(runner.send(1, runId)).toBe(true);
    expect(runner.send(2, runId)).toBe(true);
    await waitFor(() => received.includes("ready"));
    for (let n = 3; n <= 20; n++) {
      expect(runner.send(n, runId)).toBe(true);
    }
    await waitFor(() => received.length === 21, {
      message: () => `heard back ${JSON.stringify(received)}`,
    });
    expect(runner.send("end", runId)).toBe(true);
    const run = await finished(runner, runId);

    expect(run.status).toBe("success");
    expect(heard.slice(0, 20)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(received.filter((data) => data !== "ready")).toEqual(
      Array.from({ length: 20 }, (_, i) => ({ echo: i + 1 })),
    );
  });

  it("keeps a message sent before the run reached its session over a plain ws: url, as over a provider's", async () => {
    const { executor, heard } = echoing();
    const served = serveWebSocket(executor, { port: 0, hostname: "127.0.0.1" });
    const jobs = context();
    const runner = jobs.remoteRunner("chat", {
      url: served.url.href,
      secret: SECRET,
      health: { canary: false },
    });
    const received: unknown[] = [];
    runner.on("message", (_record, data) => received.push(data));
    try {
      await runner.start();
      const runId = await trigger(runner);
      // Before its session: it must be kept, not refused as on plain HTTP.
      expect(runner.send(1, runId)).toBe(true);
      await waitFor(() => received.includes("ready"));
      expect(runner.send("end", runId)).toBe(true);
      const run = await finished(runner, runId);
      expect(run.status).toBe("success");
      expect(heard).toEqual([1, "end"]);
    } finally {
      await jobs.close();
      await served.stop(true);
    }
  });

  it("refuses a message over the session's frame limit, both ways", async () => {
    let refused: unknown;
    const executor = createRemoteExecutor({
      secret: SECRET,
      // Its own limit, under the session's: what its runs may send.
      maxBodyBytes: 50_000,
      runs: {
        big: async (ctx) =>
          await new Promise((resolve) => {
            ctx.send("ready");
            ctx.onMessage(() => {
              try {
                ctx.send("x".repeat(70_000));
              } catch (error) {
                refused = error;
              }
              resolve("done");
            });
          }),
      },
    });
    const { provider } = memorySessions(executor);
    const jobs = context();
    const runner = jobs.remoteRunner("big", {
      provider,
      url: "https://sessions.invalid/big",
      secret: SECRET,
      health: { canary: false },
    } as never);
    const received: unknown[] = [];
    runner.on("message", (_record, data) => received.push(data));
    await runner.start();
    const runId = await trigger(runner);
    await waitFor(() => received.includes("ready"));
    expect(() => runner.send("y".repeat(70_000), runId)).toThrow(
      RemoteMessageTooLargeError,
    );
    expect(runner.send("small", runId)).toBe(true);
    const run = await finished(runner, runId);
    expect(run.status).toBe("success");
    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).name).toBe("RemoteMessageTooLargeError");
  });
});

describe("the executor's runs", () => {
  const URL_ = "http://127.0.0.1/jobs";
  const RUN = { runnerName: "Nightly", source: "manual", startedAt: 1 };
  const executor = () =>
    createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "a job" },
      runs: {
        nightly: async (ctx) => ({ ran: ctx.runnerId, args: ctx.args }),
      },
    });

  it("runs an invoke of kind run on its runs handler, by the runner id", async () => {
    const answer = await read(
      await executor()(
        await signedPost(
          URL_,
          invoke([job({ name: "nightly", data: { day: 1 } })], {
            kind: "run",
            run: RUN,
            queue: "nightly",
          } as never),
        ),
      ),
    );
    expect(answer.status).toBe(200);
    expect(answer.body.outcomes[0]).toMatchObject({
      op: "result",
      result: { ran: "nightly", args: { day: 1 } },
    });
  });

  it("keeps runs and jobs apart: a job never reaches a run handler, nor a run a job handler", async () => {
    const asJob = await read(
      await executor()(
        await signedPost(URL_, invoke([job({ name: "nightly" })])),
      ),
    );
    expect(asJob.body.outcomes[0]).toMatchObject({
      op: "fail",
      status: "handler-not-found",
    });
    const asRun = await read(
      await executor()(
        await signedPost(
          URL_,
          invoke([job({ name: "resize" })], { kind: "run", run: RUN } as never),
        ),
      ),
    );
    expect(asRun.body.outcomes[0]).toMatchObject({
      op: "fail",
      status: "handler-not-found",
      error: { message: 'No run handler for runner "resize" on this executor' },
    });
  });

  it("refuses an invoke of kind run with more than one run, or without its run block", async () => {
    const two = await read(
      await executor()(
        await signedPost(
          URL_,
          invoke([job({ name: "nightly" }), job({ name: "nightly" })], {
            kind: "run",
            run: RUN,
          } as never),
        ),
      ),
    );
    expect(two.status).toBe(400);
    expect(JSON.stringify(two.body)).toContain("exactly one run");
    const bare = await read(
      await executor()(
        await signedPost(
          URL_,
          invoke([job({ name: "nightly" })], { kind: "run" } as never),
        ),
      ),
    );
    expect(bare.status).toBe(400);
    expect(JSON.stringify(bare.body)).toContain("carries its run");
  });
});

describe("remote runner options", () => {
  it("refuses executionMode remote, and remote in allowedOverrides, on a runner made any other way", () => {
    const jobs = context();
    expect(() =>
      jobs.runner({
        id: "local",
        file: import.meta.path,
        executionMode: "remote",
      }),
    ).toThrow(/only when jobs.remoteRunner\(\) makes it/);
    expect(() =>
      jobs.runner({
        id: "local-2",
        file: import.meta.path,
        allowedOverrides: { executionModes: ["in-process", "remote"] },
      }),
    ).toThrow(ConfigError);
  });

  it("refuses runs beside a target on the executor", () => {
    expect(() =>
      createRemoteExecutor({
        secret: SECRET,
        runs: { a: async () => 1 },
        target: { run: async () => 1 } as never,
      } as never),
    ).toThrow(/give runs or target, not both/);
  });

  it("a remote runner offers no other mode to an override", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      runs: { r: async () => 1 },
    });
    const server = served(executor);
    const jobs = context();
    const runner = jobs.remoteRunner("r", { url: server.url, secret: SECRET });
    await runner.start();
    const info = await runner.info();
    expect(info.config.allowed).toEqual(["remote"]);
    await expect(
      runner.updateConfig({ executionMode: "in-process" }),
    ).rejects.toThrow();
  });
});
