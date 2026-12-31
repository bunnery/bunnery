/**
 * The dialler every reversed binding shares (`lib/remote/serve/dialer.ts`),
 * over in-memory pairs: a real executor dials a real listening worker, so
 * both halves of the reversed handshake are what is tested. The executor
 * sends its `hello` with the handshake document, resumes a dropped session
 * with `hello.resume` (dialling `welcome.resumeAt` first), gives a session
 * up after `abandonAfterMs`, backs off a refusal, answers `/readyz` from
 * whether it is connected, and drains on `stop()`.
 */

import type {
  DuplexSession,
  TransportCapabilities,
} from "../../lib/provider/index";
import type { RemoteExecutor } from "../../lib/remote/index";
import type { DialConnection } from "../../lib/remote/serve/dialer";
import type { SessionPair } from "../helpers/sessionPair";
import { getPort, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import { defineComputeProvider } from "../../lib/provider/index";
import { createRemoteExecutor } from "../../lib/remote/index";
import {
  createDialer,
  readDialerSettings,
} from "../../lib/remote/serve/dialer";
import { testNamespace, waitFor } from "../helpers";
import { gate, SECRET } from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

const CAPABILITIES: TransportCapabilities = {
  binding: "memory-reverse",
  shape: "session",
  direction: "reverse",
  streaming: true,
  duplex: true,
  ordered: true,
  reliable: true,
  flowControl: true,
  maxFrameBytes: 1024 * 1024,
  maxMessageBytes: 1024 * 1024,
  encoding: "text",
  confidential: true,
  resumable: true,
  maxDurationMs: 60_000,
};

const open: {
  jobs: BunJobs[];
  dialers: { stop: (force?: boolean) => Promise<void> }[];
} = { jobs: [], dialers: [] };

setDefaultTimeout(20_000);

afterEach(async () => {
  await Promise.all(open.dialers.map((dialer) => dialer.stop(true)));
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  open.jobs = [];
  open.dialers = [];
});

function context() {
  const jobs = new BunJobs({
    namespace: testNamespace("rdl"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/**
 * A listening provider over in-memory pairs, at as many addresses as a
 * test names: `connect(address)` is the executor dialling one, and fails
 * while that address is `down`.
 */
function reverseProvider() {
  const waiting: DuplexSession[] = [];
  let wake: (() => void) | undefined;
  const pairs: SessionPair[] = [];
  const dialled: string[] = [];
  const down = new Set<string>();
  const make = defineComputeProvider<{ region: string }>({
    name: "@acme/bun-jobs-provider-memory-reverse",
    version: "1.0.0",
    kind: "memory-reverse",
    apiVersion: { core: "0.1", execute: "0.2" },
    execute: () => ({
      capabilities: CAPABILITIES,
      async *listen(ctx) {
        while (!ctx.signal.aborted) {
          const next = waiting.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            ctx.signal.addEventListener("abort", () => resolve(), {
              once: true,
            });
          });
        }
      },
    }),
  });
  const connect = async (address: string): Promise<DialConnection> => {
    dialled.push(address);
    if (down.has(address)) {
      throw new Error(`nothing listens at ${address}`);
    }
    const pair = sessionPair(address);
    pairs.push(pair);
    waiting.push(pair.gateway);
    wake?.();
    return {
      io: pair.executor,
      closed: pair.gateway.closed.then((close) => ({
        ...(typeof close.code === "string" ? { code: close.code } : {}),
      })),
    };
  };
  return { provider: make({ region: "local" }), pairs, dialled, down, connect };
}

/** A worker listening through `reverse`. */
function listening(
  jobs: BunJobs,
  reverse: ReturnType<typeof reverseProvider>,
  extra: {
    executors?: string[];
    advertise?: string;
    resumeWindowMs?: number;
  } = {},
) {
  return jobs.remoteWorker(
    "media",
    {
      provider: reverse.provider,
      listen: {
        url: "memory://shared/jobs",
        ...(extra.executors === undefined
          ? {}
          : { executors: extra.executors }),
        ...(extra.advertise === undefined
          ? {}
          : { advertise: extra.advertise }),
      },
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      ...(extra.resumeWindowMs === undefined
        ? {}
        : { heartbeat: { resumeWindowMs: extra.resumeWindowMs } }),
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000, concurrency: 8 },
  );
}

/** An executor whose `resize` waits until `release()`, counting its runs. */
function executorWith(options: { max?: number } = {}) {
  // Opened once and left open: a run that starts after `release()` runs on.
  const release = gate();
  const runs: string[] = [];
  const logs: { level: string; message: string }[] = [];
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: "media-executor",
    maxConcurrency: options.max ?? 2,
    onLog: (level, message) => logs.push({ level, message }),
    handlers: {
      resize: async (job) => {
        runs.push(job.id);
        await release.promise;
        return `resized ${String((job.data as { n?: number }).n)}`;
      },
    },
  });
  return {
    executor,
    runs,
    logs,
    release: () => release.open(),
  };
}

/** A dialler over `reverse`, stopped after the test. */
function dial(
  executor: RemoteExecutor,
  reverse: ReturnType<typeof reverseProvider>,
  options: {
    sessions?: number;
    abandonAfterMs?: number;
    healthPort?: number;
    name?: string;
  } = {},
) {
  const dialer = createDialer(executor, {
    fn: "dialTest()",
    url: new URL("memory://shared/jobs"),
    label: (address) => address,
    connect: (address) => reverse.connect(address),
    ...readDialerSettings(options, "dialTest()"),
  });
  open.dialers.push(dialer);
  return dialer;
}

async function completed(jobs: BunJobs, id: string) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === "completed",
    {
      timeout: 8_000,
      message: async () =>
        `job ${id} is ${(await jobs.queue("media").getJob(id))?.state}`,
    },
  );
  return (await jobs.queue("media").getJob(id))!;
}

/** The hellos the executor sent, parsed, in order. */
function hellos(reverse: ReturnType<typeof reverseProvider>) {
  return reverse.pairs.flatMap((pair) =>
    pair.wire
      .filter((entry) => entry.from === "e" && entry.text.includes('"hello"'))
      .map(
        (entry) =>
          JSON.parse(entry.text.split(" ").slice(4).join(" ")) as {
            role: string;
            executor?: string;
            name?: string;
            names?: string[];
            capacity?: { max: number };
            resume?: { sid: string; received: number };
          },
      ),
  );
}

describe("an executor dialling a listening worker", () => {
  it("sends a hello with its handshake document and runs the worker's jobs", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse);
    const { executor, release } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse);
    const job = await jobs.queue("media").add("resize", { n: 1 });
    await waitFor(() => dialer.connected);
    expect(dialer.sessions).toBe(1);
    release();
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 1");
    const [hello] = hellos(reverse);
    expect(hello?.role).toBe("executor");
    expect(hello?.name).toBe("media-executor");
    expect(hello?.names).toEqual(["resize"]);
    expect(hello?.capacity?.max).toBe(2);
    expect(hello?.executor).toMatch(/^x_/);
    expect(hello?.resume).toBeUndefined();
    expect(worker.target.remote?.sessions?.open).toBe(1);
  });

  it("resumes a session cut mid-attempt, so the attempt runs once and completes", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse);
    const { executor, runs, release } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse);
    const job = await jobs.queue("media").add("resize", { n: 2 });
    await waitFor(() => runs.length === 1);
    reverse.pairs[0].drop();
    await waitFor(() => !dialer.connected, { timeout: 2_000 });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    release();
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 2");
    expect(runs, "the attempt ran once").toEqual([job.id]);
    const sent = hellos(reverse);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.resume?.sid).toContain(".");
    expect(sent[1]?.executor).toBe(sent[0]?.executor);
    expect(worker.target.remote?.sessions?.resumed).toBe(1);
  });

  it("resumes at the worker's own address first, and the shared one second", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse, {
      advertise: "memory://worker-1/jobs",
    });
    const { executor, runs, release } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse);
    const job = await jobs.queue("media").add("resize", { n: 3 });
    await waitFor(() => runs.length === 1);
    reverse.down.add("memory://shared/jobs");
    reverse.pairs[0].drop();
    await waitFor(() => dialer.connected && reverse.pairs.length === 2, {
      timeout: 5_000,
    });
    expect(reverse.dialled).toEqual([
      "memory://shared/jobs",
      "memory://worker-1/jobs",
    ]);
    release();
    await completed(jobs, job.id);
    expect(worker.target.remote?.sessions?.resumed).toBe(1);
    // The control: the worker's own address down too, the shared one is
    // tried next.
    reverse.down.delete("memory://shared/jobs");
    reverse.down.add("memory://worker-1/jobs");
    reverse.pairs[1].drop();
    await waitFor(() => dialer.connected && reverse.pairs.length === 3, {
      timeout: 5_000,
    });
    expect(reverse.dialled.slice(2)).toEqual([
      "memory://worker-1/jobs",
      "memory://shared/jobs",
    ]);
  });

  it("opens a new session once the worker gave the old one up, and the worker asks about its attempt there", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse, { resumeWindowMs: 1_000 });
    const { executor, runs, release } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse);
    const job = await jobs.queue("media").add("resize", { n: 4 });
    await waitFor(() => runs.length === 1);
    reverse.down.add("memory://shared/jobs");
    reverse.pairs[0].drop();
    // Past the worker's resume window, the attempt finishes here.
    await Bun.sleep(1_500);
    release();
    await Bun.sleep(50);
    reverse.down.delete("memory://shared/jobs");
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 4");
    expect(runs, "the attempt ran once").toEqual([job.id]);
    expect(worker.target.remote?.sessions?.resumed ?? 0).toBe(0);
    // It asked to resume, was told the session is gone, and opened a new one.
    expect(hellos(reverse).at(-1)?.resume).toBeDefined();
  });

  it("gives a session up after abandonAfterMs and opens a new one", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    // The worker gives the old session up after its own window, and asks
    // the new one about the attempt.
    const worker = listening(jobs, reverse, { resumeWindowMs: 1_000 });
    const { executor, runs, release, logs } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse, { abandonAfterMs: 1_000 });
    const job = await jobs.queue("media").add("resize", { n: 5 });
    await waitFor(() => runs.length === 1);
    reverse.down.add("memory://shared/jobs");
    reverse.pairs[0].drop();
    await Bun.sleep(1_300);
    reverse.down.delete("memory://shared/jobs");
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    // A new session: its hello asks to resume nothing.
    expect(hellos(reverse).at(-1)?.resume).toBeUndefined();
    expect(logs.some((log) => log.message.includes("not resumed within"))).toBe(
      true,
    );
    release();
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 5");
    expect(runs).toEqual([job.id]);
  });

  it("is refused by name with EXECUTOR_UNKNOWN, and dials again only after 30 s", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse, { executors: ["media-executor"] });
    void worker.run();
    const intruder = executorWith();
    const refused = dial(intruder.executor, reverse, { name: "intruder" });
    await waitFor(() =>
      intruder.logs.some((log) => log.message.includes("EXECUTOR_UNKNOWN")),
    );
    await Bun.sleep(600);
    expect(reverse.dialled, "one dial, then the long wait").toHaveLength(1);
    expect(refused.connected).toBe(false);
    expect(
      intruder.logs.find((log) => log.message.includes("EXECUTOR_UNKNOWN"))
        ?.level,
    ).toBe("warn");
    // The control: the name it lists is let in.
    const named = executorWith();
    const accepted = dial(named.executor, reverse);
    await waitFor(() => accepted.connected);
  });

  it("keeps several sessions, and the worker counts the executor's capacity once", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse);
    const { executor, runs, release } = executorWith({ max: 2 });
    void worker.run();
    const dialer = dial(executor, reverse, { sessions: 3 });
    await waitFor(() => dialer.sessions === 3);
    const ids = (
      await Promise.all(
        [1, 2, 3, 4, 5].map((n) => jobs.queue("media").add("resize", { n })),
      )
    ).map((job) => job.id);
    await waitFor(() => runs.length === 2);
    await Bun.sleep(200);
    expect(runs, "two free slots, whatever the sessions").toHaveLength(2);
    const executors = new Set(hellos(reverse).map((hello) => hello.executor));
    expect(executors.size, "one executor id across its sessions").toBe(1);
    release();
    for (const id of ids) {
      await completed(jobs, id);
    }
  });

  it("drains on stop: the attempt finishes and is delivered before the session closes", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse);
    const { executor, runs, release } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse);
    const job = await jobs.queue("media").add("resize", { n: 6 });
    await waitFor(() => runs.length === 1);
    let stopped = false;
    const stopping = dialer.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(100);
    expect(stopped, "waits for the attempt").toBe(false);
    release();
    await stopping;
    expect(dialer.connected).toBe(false);
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 6");
    const dialled = reverse.dialled.length;
    await Bun.sleep(700);
    expect(reverse.dialled, "nothing dialled after stop").toHaveLength(dialled);
  });

  it("cuts every channel on stop(true)", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse);
    const { executor, runs, release } = executorWith();
    void worker.run();
    const dialer = dial(executor, reverse);
    await jobs.queue("media").add("resize", { n: 7 });
    await waitFor(() => runs.length === 1);
    await dialer.stop(true);
    expect(dialer.connected).toBe(false);
    await waitFor(() => worker.target.remote?.sessions?.open === 0, {
      timeout: 2_000,
    });
    release();
  });

  it("answers /readyz 200 only while a session is connected", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse);
    const { executor } = executorWith();
    reverse.down.add("memory://shared/jobs");
    const port = await getPort();
    const dialer = dial(executor, reverse, { healthPort: port });
    void worker.run();
    const readyz = `http://127.0.0.1:${port}/readyz`;
    const before = await fetch(readyz);
    expect(before.status).toBe(503);
    expect(await before.json()).toEqual({
      ready: false,
      reason: "not connected to a worker",
    });
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
    reverse.down.delete("memory://shared/jobs");
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    expect((await fetch(readyz)).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${port}/elsewhere`)).status).toBe(
      404,
    );
    await dialer.stop();
    await expect(fetch(readyz)).rejects.toThrow();
  });

  it("refuses unusable options before dialling", () => {
    expect(() => readDialerSettings({ sessions: 0 }, "dialTest()")).toThrow(
      /sessions must be a whole number from 1 to 64/,
    );
    expect(() => readDialerSettings({ sessions: 65 }, "dialTest()")).toThrow(
      ConfigError,
    );
    expect(() =>
      readDialerSettings({ abandonAfterMs: 999 }, "dialTest()"),
    ).toThrow(/abandonAfterMs must be a whole number from 1000 to 3600000/);
    expect(() => readDialerSettings({ healthPort: -1 }, "dialTest()")).toThrow(
      /healthPort/,
    );
    expect(() => readDialerSettings({ name: "" }, "dialTest()")).toThrow(
      /name must be a non-empty string/,
    );
    expect(() =>
      createDialer((async () => new Response()) as never, {
        fn: "dialTest()",
        url: new URL("memory://x"),
        label: String,
        connect: async () => {
          throw new Error("unused");
        },
        ...readDialerSettings({}, "dialTest()"),
      }),
    ).toThrow(
      /the first argument is the executor createRemoteExecutor\(\) returns/,
    );
    // The control: the defaults.
    expect(readDialerSettings({}, "dialTest()")).toEqual({
      sessions: 1,
      abandonAfterMs: 60_000,
    });
  });
});
