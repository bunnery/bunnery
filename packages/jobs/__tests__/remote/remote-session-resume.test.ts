/**
 * Resuming a remote worker's session: a real `createRemoteExecutor()` and
 * a worker over in-memory session pairs whose facet declares the channel
 * resumable. A cut channel is reopened, the `hello` names the session,
 * and both sides send again what the other has not received; a session
 * the executor no longer has is asked about with `status` instead.
 */

import type {
  DuplexSession,
  TransportCapabilities,
} from "../../lib/provider/index";
import type { RemoteExecutor } from "../../lib/remote";
import type { SessionPair } from "../helpers/sessionPair";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { defineComputeProvider } from "../../lib/provider/index";
import { createRemoteExecutor } from "../../lib/remote";
import { ConfigError } from "../../lib/shared/errors";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

const opened: { jobs: BunJobs[] } = { jobs: [] };

afterEach(async () => {
  await Promise.all(opened.jobs.map((jobs) => jobs.close()));
  opened.jobs = [];
});

/** A context on a memory driver, closed after the test. */
function context() {
  const jobs = new BunJobs({
    namespace: testNamespace("rsr"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  opened.jobs.push(jobs);
  return jobs;
}

/** The stored record of a job, once it reaches `state`. */
async function settles(jobs: BunJobs, id: string, state: string) {
  const read = async () => {
    const record = await jobs.queue("media").getJob(id);
    if (!record) {
      throw new Error(`job ${id} is gone`);
    }
    return record;
  };
  await waitFor(async () => (await read()).state === state, {
    timeout: 10_000,
    message: async () =>
      `job ${id} never reached ${state}: ${JSON.stringify(await read())}`,
  });
  return await read();
}

/** The capabilities of the in-memory channel, `resumable` as asked. */
function capabilities(resumable: boolean): TransportCapabilities {
  return {
    binding: "memory-session",
    shape: "session",
    direction: "forward",
    streaming: true,
    duplex: true,
    ordered: true,
    reliable: true,
    flowControl: false,
    maxFrameBytes: 1_000_000,
    maxMessageBytes: 1_000_000,
    encoding: "text",
    confidential: true,
    resumable,
    maxDurationMs: 60_000,
  };
}

/**
 * A provider whose facet opens in-memory sessions to `executor`; `offline`
 * makes `open()` throw, as an unreachable executor does.
 */
function memorySessions(executor: RemoteExecutor, resumable = true) {
  const pairs: SessionPair[] = [];
  const state = { offline: false, poison: undefined as string | undefined };
  const make = defineComputeProvider<{ region: string }>({
    name: "@acme/bun-jobs-provider-memory-session",
    version: "1.0.0",
    kind: "memory-session",
    apiVersion: { core: "0.1", execute: "0.2" },
    execute: () => ({
      capabilities: capabilities(resumable),
      open: async (): Promise<DuplexSession> => {
        if (state.offline) {
          throw new Error("the executor is unreachable");
        }
        const pair = sessionPair(`memory-${pairs.length + 1}`);
        pairs.push(pair);
        executor.acceptSession(pair.executor);
        const decoder = new TextDecoder();
        return {
          ...pair.gateway,
          // A frame naming `poison` kills the channel it is sent on.
          send: async (frame) => {
            if (
              state.poison !== undefined &&
              decoder.decode(frame).includes(state.poison)
            ) {
              pair.drop();
              throw new Error("the channel died");
            }
            await pair.gateway.send(frame);
          },
        };
      },
    }),
  });
  return { provider: make({ region: "local" }), pairs, state };
}

/** A worker over the provider, its health probes off. */
function worker(
  jobs: BunJobs,
  provider: ReturnType<typeof memorySessions>["provider"],
  heartbeat: Record<string, number> = {},
) {
  return jobs.remoteWorker(
    "media",
    {
      provider,
      url: "https://sessions.invalid/media",
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000, ...heartbeat },
    },
    { pollInterval: 5, maxBlock: 10, publish: true },
  );
}

/** The ops of a pair's frames, in order, without the keepalive traffic. */
function ops(pair: SessionPair, from?: "g" | "e"): string[] {
  return pair.wire
    .filter((frame) => from === undefined || frame.from === from)
    .map((frame) => JSON.parse(frame.text.split(" ").slice(4).join(" ")))
    .map((message: { op: string }) => message.op)
    .filter((op) => !["heartbeat", "ping", "pong", "ack"].includes(op));
}

/** The JSON of the first frame on a pair whose op is `op`. */
function first(pair: SessionPair, op: string): Record<string, unknown> {
  const frame = pair.wire.find((entry) => entry.text.includes(`"op":"${op}"`))!;
  return JSON.parse(frame.text.split(" ").slice(4).join(" "));
}

/** A gate a handler waits on. */
function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { wait: promise, open: () => resolve() };
}

describe("a resumable session", () => {
  it("is resumed after a cut: the attempt runs once, what was lost on the way is sent again, and the record counts it resumed", async () => {
    let calls = 0;
    const midway = gate();
    const executor = createRemoteExecutor({
      secret: SECRET,
      idempotencyTtl: 0,
      handlers: {
        resize: async (job) => {
          calls += 1;
          await job.updateProgress(10);
          await midway.wait;
          await job.updateProgress(90);
          return "small";
        },
      },
    });
    const { provider, pairs } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider);
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    await waitFor(() => ops(pairs[0] ?? sessionPair()).includes("progress"), {
      timeout: 5_000,
    });
    // What the executor sends from now on is lost with the channel.
    pairs[0].hold("g");
    midway.open();
    await waitFor(() => ops(pairs[0], "e").includes("result"), {
      timeout: 5_000,
    });
    pairs[0].drop();
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toBe("small");
    expect(calls, "the attempt ran once").toBe(1);
    expect(pairs).toHaveLength(2);
    const hello = first(pairs[1], "hello") as {
      resume: { sid: string; received: number };
    };
    const welcome = first(pairs[1], "welcome") as {
      resumed: { sid: string; received: number };
      features: Record<string, string>;
    };
    expect(hello.resume.sid).toBe(welcome.resumed.sid);
    expect(welcome.features.resume).toBe("v1");
    // The result the first channel lost is the very line sent again.
    const lost = pairs[0].wire.find(
      (frame) => frame.from === "e" && frame.text.includes('"op":"result"'),
    )!.text;
    expect(pairs[1].wire.map((frame) => frame.text)).toContain(lost);
    expect(
      ops(pairs[1]),
      "no new invoke: the session carried on",
    ).not.toContain("invoke");
    expect(w.target.remote?.sessions).toMatchObject({ resumed: 1, lost: 0 });
  });

  it("negative control: the same cut over a channel that is not resumable loses the session, and the attempt is asked about with status", async () => {
    let calls = 0;
    const midway = gate();
    const executor = createRemoteExecutor({
      secret: SECRET,
      idempotencyTtl: 0,
      handlers: {
        resize: async () => {
          calls += 1;
          await midway.wait;
          return "small";
        },
      },
    });
    const { provider, pairs } = memorySessions(executor, false);
    const jobs = context();
    const w = worker(jobs, provider);
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    await waitFor(() => ops(pairs[0] ?? sessionPair()).includes("accepted"), {
      timeout: 5_000,
    });
    pairs[0].hold("g");
    midway.open();
    await waitFor(() => ops(pairs[0], "e").includes("result"), {
      timeout: 5_000,
    });
    pairs[0].drop();
    const record = await settles(jobs, job.id, "completed");
    // The outcome the executor kept answers the status question.
    expect(record.returnValue).toBe("small");
    expect(calls).toBe(1);
    expect(first(pairs[1], "hello").resume).toBeUndefined();
    expect(ops(pairs[1])).toContain("status");
    expect(w.target.remote?.sessions).toMatchObject({ resumed: 0, lost: 1 });
  });

  it("a session whose outbox overflowed while it was detached is not resumed: the executor answers status from the outcome it kept", async () => {
    let calls = 0;
    const midway = gate();
    const executor = createRemoteExecutor({
      secret: SECRET,
      idempotencyTtl: 0,
      resumeBufferBytes: 65_536,
      handlers: {
        resize: async (job) => {
          calls += 1;
          await midway.wait;
          for (let line = 0; line < 12; line += 1) {
            await job.log("x".repeat(8_000));
          }
          return "small";
        },
      },
    });
    const { provider, pairs, state } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider);
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    await waitFor(() => ops(pairs[0] ?? sessionPair()).includes("accepted"), {
      timeout: 5_000,
    });
    // The channel drops and stays down while the handler fills the outbox.
    state.offline = true;
    pairs[0].drop();
    midway.open();
    await Bun.sleep(300);
    state.offline = false;
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toBe("small");
    expect(calls).toBe(1);
    const last = pairs.at(-1)!;
    expect(first(last, "hello").resume).toMatchObject({
      sid: expect.any(String),
    });
    expect(first(last, "welcome").resumed).toBeNull();
    expect(ops(last)).toContain("status");
    expect(w.target.remote?.sessions).toMatchObject({ resumed: 0, lost: 1 });
  });

  it("a session that cannot be resumed within resumeWindowMs is lost, and its attempt is asked about once a session opens", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      idempotencyTtl: 0,
      handlers: { resize: async () => "small" },
    });
    const { provider, pairs, state } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider, { resumeWindowMs: 1_000 });
    void w.run();
    // A first job opens the session.
    const warm = await jobs.queue("media").add("resize", {});
    await settles(jobs, warm.id, "completed");
    state.offline = true;
    pairs[0].drop();
    await waitFor(() => w.target.remote?.sessions?.lost === 1, {
      timeout: 5_000,
      message: () => JSON.stringify(w.target.remote?.sessions),
    });
    expect(pairs).toHaveLength(1);
    state.offline = false;
    const job = await jobs.queue("media").add("resize", {});
    expect((await settles(jobs, job.id, "completed")).returnValue).toBe(
      "small",
    );
  });
});

describe("a frame that kills every channel it is sent on", () => {
  it("is resumed with backoff within one window, then the session is lost; not resumed forever", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "small" },
    });
    const { provider, state } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider, { resumeWindowMs: 1_000 });
    void w.run();
    state.poison = '"op":"invoke"';
    await jobs.queue("media").add("resize", {});
    await Bun.sleep(2_500);
    const sessions = w.target.remote?.sessions;
    // Each resume replays the invoke, which kills the new channel at once:
    // without a bound, thousands of resumes a second.
    expect(sessions?.resumed ?? 0).toBeLessThan(40);
    expect(sessions?.lost ?? 0).toBeGreaterThanOrEqual(1);
    state.poison = undefined;
    await w.close({ force: true });
  }, 20_000);
});

describe("options", () => {
  it("createRemoteExecutor refuses resumeBufferBytes and resultRetentionMs out of range", () => {
    expect(() =>
      createRemoteExecutor({
        secret: SECRET,
        handlers: { a: async () => 1 },
        resumeBufferBytes: 1_000,
      }),
    ).toThrow(ConfigError);
    expect(() =>
      createRemoteExecutor({
        secret: SECRET,
        handlers: { a: async () => 1 },
        resultRetentionMs: 100,
      }),
    ).toThrow(/resultRetentionMs must be a whole number from 1000 to 86400000/);
  });

  it("a remote target refuses heartbeat.resumeWindowMs out of range", () => {
    const jobs = context();
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "ok" },
    });
    const { provider } = memorySessions(executor);
    expect(() => worker(jobs, provider, { resumeWindowMs: 500 })).toThrow(
      ConfigError,
    );
    expect(() => worker(jobs, provider, { resumeWindowMs: 700_000 })).toThrow(
      /resumeWindowMs must be at most 600000/,
    );
  });
});
