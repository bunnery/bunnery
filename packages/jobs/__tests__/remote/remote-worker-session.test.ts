/**
 * A remote worker over the session binding: a provider whose execute facet
 * has shape "session" and opens channels with `open()`. Each test pairs the
 * worker with a real `createRemoteExecutor()` through the in-memory session
 * pair, so every frame is signed and sequenced as on a real channel.
 */

import type { LogEvent } from "@bunnery/common";
import type {
  DuplexSession,
  ExecuteOpenContext,
  TransportCapabilities,
} from "../../lib/provider/index";
import type { RemoteExecutor } from "../../lib/remote";
import type { SessionPair } from "../helpers/sessionPair";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { defineComputeProvider } from "../../lib/provider/index";
import { createRemoteExecutor } from "../../lib/remote";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

const opened: { jobs: BunJobs[] } = { jobs: [] };

afterEach(async () => {
  await Promise.all(opened.jobs.map((jobs) => jobs.close()));
  opened.jobs = [];
});

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rws"),
    driver: new MemoryDriver(),
    logger,
  });
  opened.jobs.push(jobs);
  return jobs;
}

/** The stored record of a job. */
async function stored(jobs: BunJobs, id: string) {
  const record = await jobs.queue("media").getJob(id);
  if (!record) {
    throw new Error(`job ${id} is gone`);
  }
  return record;
}

/** Waits for a job to reach `state`. */
async function settles(jobs: BunJobs, id: string, state: string) {
  await waitFor(async () => (await stored(jobs, id)).state === state, {
    timeout: 8_000,
    message: async () =>
      `job ${id} never reached ${state}: ${JSON.stringify(await stored(jobs, id))}`,
  });
  return await stored(jobs, id);
}

const CAPABILITIES: TransportCapabilities = {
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
  resumable: false,
  maxDurationMs: 60_000,
};

/**
 * A provider whose facet opens in-memory sessions to `executor`. `pairs`
 * records every session it opened; `refuse` makes `open()` throw.
 */
function memorySessions(
  executor: RemoteExecutor,
  options: { refuse?: () => boolean; tamper?: boolean } = {},
) {
  const pairs: SessionPair[] = [];
  const contexts: ExecuteOpenContext[] = [];
  const make = defineComputeProvider<{ region: string }>({
    name: "@acme/bun-jobs-provider-memory-session",
    version: "1.0.0",
    kind: "memory-session",
    apiVersion: { core: "0.1", execute: "0.2" },
    execute: () => ({
      capabilities: CAPABILITIES,
      open: async (ctx: ExecuteOpenContext): Promise<DuplexSession> => {
        contexts.push(ctx);
        if (options.refuse?.() === true) {
          throw new Error("the broker is unreachable");
        }
        const pair = sessionPair(`memory-${pairs.length + 1}`);
        pairs.push(pair);
        executor.acceptSession(pair.executor);
        return pair.gateway;
      },
    }),
  });
  return { provider: make({ region: "local" }), pairs, contexts };
}

/** A worker over the provider, its health probes off unless asked. */
function worker(
  jobs: BunJobs,
  provider: ReturnType<typeof memorySessions>["provider"],
  extra: Record<string, unknown> = {},
) {
  return jobs.remoteWorker(
    "media",
    {
      provider,
      url: "https://sessions.invalid/media",
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      ...extra,
    } as never,
    { pollInterval: 5, maxBlock: 10, publish: true },
  );
}

describe("the session binding", () => {
  it("runs a job over a session: progress and the result arrive on it, and the record counts the session", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: {
        resize: async (job) => {
          await job.updateProgress(50);
          return "small";
        },
      },
    });
    const { provider, pairs, contexts } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider);
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toBe("small");
    expect(pairs).toHaveLength(1);
    expect(contexts[0]).toMatchObject({
      kind: "job",
      endpoint: { url: "https://sessions.invalid/media" },
    });
    const ops = pairs[0].wire
      .map((frame) => JSON.parse(frame.text.split(" ").slice(4).join(" ")).op)
      .filter(
        (op: string) =>
          op !== "heartbeat" && op !== "ping" && op !== "pong" && op !== "ack",
      );
    expect(ops).toEqual([
      "hello",
      "welcome",
      "invoke",
      "accepted",
      "progress",
      "result",
    ]);
    expect(w.target.remote).toMatchObject({
      binding: "memory-session",
      sessions: { open: 1, resumed: 0, lost: 0 },
    });
  });

  it("holds as many sessions as `sessions` says, and spreads invokes over them", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "ok" },
    });
    const { provider, pairs } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider, { sessions: 3 });
    void w.run();
    for (let index = 0; index < 6; index += 1) {
      const job = await jobs.queue("media").add("resize", { index });
      await settles(jobs, job.id, "completed");
    }
    await waitFor(() => w.target.remote?.sessions?.open === 3, {
      timeout: 3_000,
      message: () => `sessions: ${JSON.stringify(w.target.remote?.sessions)}`,
    });
    expect(pairs).toHaveLength(3);
    const invoked = pairs.map(
      (pair) =>
        pair.wire.filter((frame) => frame.text.includes('"op":"invoke"'))
          .length,
    );
    expect(invoked.filter((count) => count > 0).length).toBeGreaterThan(1);
  });

  it("runs the canary over the session before the first job", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "ok" },
    });
    const { provider, pairs } = memorySessions(executor);
    const jobs = context();
    const w = worker(jobs, provider, {
      health: { canaryIntervalMs: 0, readinessIntervalMs: 0 },
    });
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    const invokes = pairs[0].wire
      .filter((frame) => frame.text.includes('"op":"invoke"'))
      .map((frame) =>
        frame.text.includes("bun-jobs:canary") ? "canary" : "job",
      );
    expect(invokes).toEqual(["canary", "job"]);
    expect(w.target.remote?.health).toMatchObject({
      state: "healthy",
      canary: { ok: true },
    });
  });

  it("a session that goes silent is dropped after livenessTimeoutMs, counted lost, and the job runs on a new one", async () => {
    let calls = 0;
    const executor = createRemoteExecutor({
      secret: SECRET,
      heartbeatMs: 60_000,
      handlers: {
        resize: async () => {
          calls += 1;
          if (calls === 1) {
            await Bun.sleep(4_000);
          }
          return `run ${calls}`;
        },
      },
    });
    const { provider, pairs } = memorySessions(executor);
    const logger = createTestLogger();
    const jobs = context(logger.logger);
    const w = worker(jobs, provider, {
      heartbeat: { keepaliveMs: 1_000, livenessTimeoutMs: 2_000 },
    });
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    await waitFor(() => pairs.length === 1 && calls === 1, { timeout: 3_000 });
    // Nothing the executor sends reaches the worker from now on.
    pairs[0].hold("g");
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toMatch(/^run [12]$/);
    expect(pairs.length).toBeGreaterThanOrEqual(2);
    expect(w.target.remote?.sessions?.lost).toBeGreaterThanOrEqual(1);
    const warned = logger.events
      .filter((event: LogEvent) => event.level === "warn")
      .map((event: LogEvent) => event.message);
    expect(warned).toContainEqual(
      expect.stringContaining(
        "nothing arrived on it for 2000ms, though the executor sends a heartbeat more often",
      ),
    );
  }, 15_000);

  it("a draining executor's session takes no new invoke: the next job goes to a fresh session while the running one finishes", async () => {
    const first = createRemoteExecutor({
      secret: SECRET,
      handlers: {
        resize: async (job) => {
          if ((job.data as { slow?: boolean }).slow === true) {
            await Bun.sleep(1_000);
          }
          return "first";
        },
      },
    });
    const second = createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "second" },
    });
    let current: RemoteExecutor = first;
    const pairs: SessionPair[] = [];
    const make = defineComputeProvider<{ region: string }>({
      name: "@acme/bun-jobs-provider-memory-session-two",
      version: "1.0.0",
      kind: "memory-session",
      apiVersion: { core: "0.1", execute: "0.2" },
      execute: () => ({
        capabilities: CAPABILITIES,
        open: async () => {
          const pair = sessionPair();
          pairs.push(pair);
          current.acceptSession(pair.executor);
          return pair.gateway;
        },
      }),
    });
    const jobs = context();
    const w = worker(jobs, make({ region: "local" }));
    void w.run();
    const one = await jobs.queue("media").add("resize", {});
    expect((await settles(jobs, one.id, "completed")).returnValue).toBe(
      "first",
    );
    // A slow job keeps the first session open through the drain's grace.
    const slow = await jobs.queue("media").add("resize", { slow: true });
    await waitFor(() =>
      pairs[0].wire.some(
        (frame) =>
          frame.text.includes('"op":"accepted"') &&
          frame.text.includes(slow.id),
      ),
    );
    current = second;
    const drained = first.drain({ graceMs: 5_000 });
    await waitFor(() =>
      pairs[0].wire.some((frame) => frame.text.includes('"drain":true')),
    );
    const two = await jobs.queue("media").add("resize", {});
    expect((await settles(jobs, two.id, "completed")).returnValue).toBe(
      "second",
    );
    expect((await settles(jobs, slow.id, "completed")).returnValue).toBe(
      "first",
    );
    await drained;
    expect(w.target.remote?.failures ?? 0).toBe(0);
    // Nothing was sent on the drained session after its drain.
    const drainedAt = pairs[0].wire.findIndex((frame) =>
      frame.text.includes('"drain":true'),
    );
    expect(drainedAt).toBeGreaterThan(0);
    expect(
      pairs[0].wire
        .slice(drainedAt)
        .filter((frame) => frame.text.includes('"op":"invoke"')),
    ).toHaveLength(0);
  });

  it("a hello the executor refuses opens the breaker at once, naming the key", async () => {
    const executor = createRemoteExecutor({
      secret: "another-secret-0123456789abcdefghij",
      handlers: { resize: async () => "never" },
    });
    const { provider, pairs } = memorySessions(executor);
    const logger = createTestLogger();
    const jobs = context(logger.logger);
    const w = worker(jobs, provider);
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    await waitFor(
      () =>
        logger.events.some((event: LogEvent) =>
          event.message.includes("refused the session's hello"),
        ),
      { timeout: 5_000 },
    );
    // One hello, refused: the breaker opened on it rather than retrying.
    expect(pairs).toHaveLength(1);
    expect(
      logger.events
        .map((event: LogEvent) => event.message)
        .find((message) => message.includes("refused the session's hello")),
    ).toContain(
      "it refused the session's hello (SIGNATURE_INVALID): the two sides do not share the key, or something on the way changed it",
    );
    expect((await stored(jobs, job.id)).state).not.toBe("completed");
    await w.close({ force: true });
  });

  it("an open() that throws is a failure to connect: the job is retried once one opens", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { resize: async () => "ok" },
    });
    let refusals = 2;
    const { provider } = memorySessions(executor, {
      refuse: () => refusals-- > 0,
    });
    const jobs = context();
    const w = worker(jobs, provider);
    void w.run();
    const job = await jobs.queue("media").add("resize", {});
    expect((await settles(jobs, job.id, "completed")).returnValue).toBe("ok");
    expect(refusals).toBeLessThan(0);
  });
});
