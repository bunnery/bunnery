/**
 * A remote worker that listens: executors dial in, the registry admits
 * each `hello` (or refuses it with its code), the pool answers `welcome`
 * and carries the session, and the claim gate holds the worker to what the
 * connected executors have free. The executor here is a small hand-written
 * one over an in-memory pair, so the gateway's side is what is tested.
 */

import type { LogEvent } from "@bunnery/common";
import type {
  DuplexSession,
  TransportCapabilities,
} from "../../lib/provider/index";
import type { FrameMessage } from "../../lib/remote/protocol/frame";
import type { SessionPair } from "../helpers/sessionPair";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import { defineComputeProvider } from "../../lib/provider/index";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import {
  createFrameNonce,
  HELLO_SID,
  sessionId,
} from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

const KEYS = [new TextEncoder().encode(SECRET)];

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

const open: { jobs: BunJobs[] } = { jobs: [] };

afterEach(async () => {
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  open.jobs = [];
});

function context(logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rls"),
    driver: new MemoryDriver(),
    logger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/**
 * A reverse provider over in-memory pairs: `connect()` is an executor
 * dialling in, and returns the pair's executor end.
 */
function reverseProvider() {
  const waiting: DuplexSession[] = [];
  let wake: (() => void) | undefined;
  const listens: string[] = [];
  const make = defineComputeProvider<{ region: string }>({
    name: "@acme/bun-jobs-provider-memory-reverse",
    version: "1.0.0",
    kind: "memory-reverse",
    apiVersion: { core: "0.1", execute: "0.2" },
    execute: () => ({
      capabilities: CAPABILITIES,
      async *listen(ctx) {
        listens.push(ctx.endpoint.url);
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
  return {
    provider: make({ region: "local" }),
    listens,
    connect(label = "memory"): SessionPair {
      const pair = sessionPair(label);
      waiting.push(pair.gateway);
      wake?.();
      return pair;
    },
  };
}

/** What a fake executor's `hello` says, beside the protocol's own members. */
interface DialOptions {
  name?: string;
  executor?: string;
  max?: number;
  keys?: Uint8Array[];
  role?: "executor" | "gateway";
  omitDocument?: boolean;
  nonce?: string;
  resume?: { sid: string; received: number };
  /** Finish each job as soon as it arrives. */
  auto?: boolean;
}

/** A minimal executor that dialled in: runs nothing, answers what it is told to. */
async function dialIn(pair: SessionPair, options: DialOptions = {}) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const channel =
    options.resume === undefined
      ? new SessionChannel({
          role: "e",
          keys: options.keys ?? KEYS,
          mac: nodeHmacSha256,
          send: (frame) => pair.executor.send(frame),
        })
      : (options as { channel?: SessionChannel }).channel!;
  const max = options.max ?? 2;
  const running = new Map<string, { attempt: number; fence: string }>();
  const nonce = options.nonce ?? createFrameNonce();
  const now = Date.now();
  const hello = {
    op: "hello",
    v: 1,
    protocols: [1],
    role: options.role ?? "executor",
    nonce,
    t: Math.floor(now / 1000),
    ...(options.executor === undefined ? {} : { executor: options.executor }),
    ...(options.omitDocument === true
      ? {}
      : {
          name: options.name ?? "media-executor",
          names: ["*"],
          maxBatch: 1,
          maxDurationMs: 60_000,
          capacity: { inFlight: 0, max },
          features: { resume: "1" },
        }),
    ...(options.resume === undefined ? {} : { resume: options.resume }),
    at: now,
  } as unknown as FrameMessage;
  const iterator = pair.executor.frames[Symbol.asyncIterator]();
  // A hello is MAC'd under "-": sent outside any session.
  const throwaway = new SessionChannel({
    role: "e",
    keys: options.keys ?? KEYS,
    mac: nodeHmacSha256,
    send: (frame) => pair.executor.send(frame),
  });
  await throwaway.handshake(hello, HELLO_SID);
  const first = await Promise.race([
    iterator.next(),
    Bun.sleep(2_000).then(() => "timeout" as const),
  ]);
  if (first === "timeout" || first.done === true) {
    return {
      welcome: undefined,
      channel,
      running,
      nonce,
      finish: async () => {},
      heartbeat: async () => {},
    };
  }
  const opened = await throwaway.receiveHandshake(first.value, nonce);
  if (!opened.ok) {
    throw new Error(`the welcome does not verify: ${opened.detail}`);
  }
  const welcome = opened.message;
  if (options.resume === undefined) {
    channel.begin(sessionId(nonce, String(welcome.nonce)));
  } else {
    const resumed = welcome.resumed as { received: number } | null;
    if (resumed !== null) {
      channel.attach((frame) => pair.executor.send(frame), resumed.received);
    }
  }
  /** Sends a heartbeat; `inFlight` beyond what runs here is other workers'. */
  const heartbeat = (inFlight = running.size) =>
    channel
      .send({
        op: "heartbeat",
        running: [...running.keys()].map((job) => ({ job, attempt: 1 })),
        capacity: { inFlight, max },
        at: Date.now(),
      } as unknown as FrameMessage)
      .catch(() => {});
  const finish = async (job: string, result: unknown = "done") => {
    const held = running.get(job);
    if (held === undefined) {
      throw new Error(`no job ${job} runs here`);
    }
    running.delete(job);
    await channel.send({
      op: "result",
      job,
      attempt: held.attempt,
      fence: held.fence,
      status: "completed",
      result,
      at: Date.now(),
    } as unknown as FrameMessage);
  };
  void (async () => {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) {
        return;
      }
      const receipt = await channel.receive(next.value);
      if (receipt.kind !== "message") {
        continue;
      }
      const message = receipt.message;
      if (message.op === "invoke") {
        for (const job of message.jobs as {
          id: string;
          attempt: number;
          fence: string;
        }[]) {
          running.set(job.id, { attempt: job.attempt, fence: job.fence });
          await channel.send({
            op: "accepted",
            job: job.id,
            attempt: job.attempt,
            fence: job.fence,
            at: Date.now(),
          } as unknown as FrameMessage);
          if (options.auto === true) {
            await finish(job.id);
          }
        }
      } else if (message.op === "ping") {
        await channel
          .send({ op: "pong", id: message.id, at: Date.now() })
          .catch(() => {});
      } else if (message.op === "status") {
        await channel
          .send({ op: "status-result", jobs: [], at: Date.now() } as never)
          .catch(() => {});
      }
    }
  })();
  void encoder;
  void decoder;
  return { welcome, channel, running, nonce, finish, heartbeat };
}

/** A worker listening through the reverse provider. */
function listening(
  jobs: BunJobs,
  provider: ReturnType<typeof reverseProvider>["provider"],
  extra: {
    executors?: string[];
    advertise?: string;
    resumeWindowMs?: number;
    concurrency?: number;
  } = {},
) {
  return jobs.remoteWorker(
    "media",
    {
      provider,
      listen: {
        url: "memory://listener/jobs",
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
    {
      pollInterval: 5,
      maxBlock: 10,
      lockDuration: 2_000,
      concurrency: extra.concurrency ?? 5,
    },
  );
}

async function states(jobs: BunJobs, ids: string[]) {
  return await Promise.all(
    ids.map(async (id) => (await jobs.queue("media").getJob(id))?.state),
  );
}

async function settled(jobs: BunJobs, id: string) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === "completed",
    { timeout: 5_000 },
  );
  return (await jobs.queue("media").getJob(id))!;
}

describe("a remote worker that listens", () => {
  it("claims nothing while no executor is connected, then only what the executor has free", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse.provider);
    const added = await Promise.all(
      [1, 2, 3].map((n) => jobs.queue("media").add("resize", { n })),
    );
    const ids = added.map((job) => job.id);
    void worker.run();
    await Bun.sleep(150);
    expect(reverse.listens).toEqual(["memory://listener/jobs"]);
    expect(await states(jobs, ids), "no executor: nothing claimed").toEqual([
      "waiting",
      "waiting",
      "waiting",
    ]);

    const pair = reverse.connect();
    const executor = await dialIn(pair, { max: 2 });
    expect(executor.welcome?.role).toBe("gateway");
    expect(executor.welcome?.resumed).toBeNull();
    await waitFor(() => executor.running.size === 2);
    await Bun.sleep(100);
    expect(executor.running.size, "only its two free slots").toBe(2);
    const waiting = (await states(jobs, ids)).filter(
      (state) => state === "waiting",
    );
    expect(waiting).toHaveLength(1);

    // One finishes: a slot frees, and the third is claimed at once.
    const [first] = [...executor.running.keys()];
    await executor.finish(first!);
    await waitFor(() => executor.running.size === 2, { timeout: 2_000 });
    for (const job of [...executor.running.keys()]) {
      await executor.finish(job);
    }
    for (const id of ids) {
      expect((await settled(jobs, id)).returnValue).toBe("done");
    }
    expect(worker.target.remote?.sessions?.open).toBe(1);
    await worker.close();
  });

  it("counts other workers' attempts from the executor's heartbeat, and one executor's sessions once", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse.provider);
    const ids = (
      await Promise.all(
        [1, 2, 3, 4].map((n) => jobs.queue("media").add("resize", { n })),
      )
    ).map((job) => job.id);
    void worker.run();
    // Two sessions from one executor of 3: its capacity counts once.
    const a = await dialIn(reverse.connect("a"), { max: 3, executor: "ex-1" });
    const b = await dialIn(reverse.connect("b"), { max: 3, executor: "ex-1" });
    await waitFor(() => a.running.size + b.running.size === 3);
    await Bun.sleep(100);
    expect(a.running.size + b.running.size).toBe(3);
    // Another worker took the executor's last free slot, the heartbeat
    // says: inFlight 3 of 3 with ours at 3 means none of it is others'.
    await a.heartbeat?.();
    for (const job of [...a.running.keys()]) {
      await a.finish(job);
    }
    for (const job of [...b.running.keys()]) {
      await b.finish(job);
    }
    await waitFor(
      async () =>
        (await states(jobs, ids)).filter((state) => state === "completed")
          .length === 3,
    );
    await waitFor(() => a.running.size + b.running.size === 1);
    for (const job of [...a.running.keys(), ...b.running.keys()]) {
      await (a.running.has(job) ? a : b).finish(job);
    }
    for (const id of ids) {
      await settled(jobs, id);
    }
    await worker.close();
  });

  it("takes the executor's slots other workers hold, as its heartbeat reports them, off what it claims", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse.provider);
    void worker.run();
    const executor = await dialIn(reverse.connect(), { max: 2 });
    // Other workers hold both of its slots.
    await executor.heartbeat(2);
    await Bun.sleep(50);
    const job = await jobs.queue("media").add("resize", {});
    await Bun.sleep(200);
    expect(executor.running.size, "no free slot: nothing sent").toBe(0);
    expect((await jobs.queue("media").getJob(job.id))?.state).toBe("waiting");
    // One frees: the heartbeat wakes the worker, which claims at once.
    await executor.heartbeat(1);
    await waitFor(() => executor.running.size === 1, { timeout: 1_000 });
    await executor.finish(job.id);
    await settled(jobs, job.id);
    await worker.close();
  });

  it("refuses an executor whose hello does not verify, is stale or replayed, is not an executor's, or names an executor it does not accept", async () => {
    const reverse = reverseProvider();
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const worker = listening(jobs, reverse.provider, {
      executors: ["media-executor"],
    });
    void worker.run();
    const refusal = async (pair: SessionPair) =>
      (await pair.gateway.closed).code;

    const wrongKey = reverse.connect();
    await dialIn(wrongKey, {
      keys: [new TextEncoder().encode("another-secret-of-thirty-two-bytes-x")],
    });
    expect(await refusal(wrongKey)).toBe("SIGNATURE_INVALID");

    const unknown = reverse.connect();
    await dialIn(unknown, { name: "someone-else" });
    expect(await refusal(unknown)).toBe("EXECUTOR_UNKNOWN");

    const gateway = reverse.connect();
    await dialIn(gateway, { role: "gateway" });
    expect(await refusal(gateway)).toBe("VALIDATION");

    const bare = reverse.connect();
    await dialIn(bare, { omitDocument: true });
    expect(await refusal(bare)).toBe("VALIDATION");

    const nonce = createFrameNonce();
    const once = reverse.connect();
    const admitted = await dialIn(once, { nonce });
    expect(admitted.welcome?.op, "the control: a good hello is admitted").toBe(
      "welcome",
    );
    const again = reverse.connect();
    await dialIn(again, { nonce });
    expect(await refusal(again)).toBe("REPLAYED");

    const warned = events.filter(
      (event: LogEvent) =>
        event.level === "warn" && event.message.includes("was refused"),
    );
    expect(warned.map((event) => event.fields?.code).sort()).toEqual([
      "EXECUTOR_UNKNOWN",
      "REPLAYED",
      "SIGNATURE_INVALID",
      "VALIDATION",
      "VALIDATION",
    ]);
    await worker.close();
  });

  it("resumes a session the executor dials again within the window, sending resumeAt, and carries its attempt on", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse.provider, {
      advertise: "wss://worker-1.internal:8443/bun-jobs",
      resumeWindowMs: 1_000,
    });
    void worker.run();
    const job = await jobs.queue("media").add("resize", {});
    const first = reverse.connect("first");
    const executor = await dialIn(first, { max: 1, executor: "ex-1" });
    expect(executor.welcome?.resumeAt).toBe(
      "wss://worker-1.internal:8443/bun-jobs",
    );
    await waitFor(() => executor.running.size === 1);
    first.drop();
    await waitFor(() => worker.target.remote?.sessions?.open === 0);

    const second = reverse.connect("second");
    executor.channel.detach();
    const resumed = await dialIn(second, {
      max: 1,
      executor: "ex-1",
      resume: {
        sid: executor.channel.sid!,
        received: executor.channel.delivered,
      },
      channel: executor.channel,
    } as DialOptions);
    expect(resumed.welcome?.resumed).toEqual({
      sid: executor.channel.sid,
      received: expect.any(Number),
    });
    // Resumed, it outlives the window it was resumed within.
    await Bun.sleep(1_200);
    await executor.finish(job.id);
    expect((await settled(jobs, job.id)).returnValue).toBe("done");
    expect(worker.target.remote?.sessions).toEqual({
      open: 1,
      resumed: 1,
      lost: 0,
    });
    await worker.close();
  });

  it("gives a session up when its executor does not come back within resumeWindowMs, and sends its attempt again to the next", async () => {
    const reverse = reverseProvider();
    const jobs = context();
    const worker = listening(jobs, reverse.provider, { resumeWindowMs: 1_000 });
    void worker.run();
    const job = await jobs.queue("media").add("resize", {});
    const first = reverse.connect();
    const executor = await dialIn(first, { max: 1, executor: "ex-1" });
    await waitFor(() => executor.running.size === 1);
    const dropped = Date.now();
    first.drop();
    await Bun.sleep(300);
    // Another executor arrives within the window: the dropped session is
    // still held for its own executor, so its attempt is not moved yet.
    const next = await dialIn(reverse.connect(), {
      max: 1,
      executor: "ex-2",
      auto: true,
    });
    expect(next.welcome?.resumed).toBeNull();
    expect(worker.target.remote?.sessions?.lost).toBe(0);
    // Past the window, the session is lost: the worker asks the next
    // executor about the attempt, hears it does not know it, and sends it
    // again there (a transport retry: the attempt does not move).
    const record = await settled(jobs, job.id);
    expect(Date.now() - dropped).toBeGreaterThanOrEqual(950);
    expect(record.attemptsMade).toBe(1);
    expect(record.returnValue).toBe("done");
    expect(worker.target.remote?.sessions?.lost).toBe(1);
    await worker.close();
  });
});

describe("listen options", () => {
  const base = { kind: "endpoint", secret: SECRET } as const;
  const reverse = reverseProvider();

  it("takes url or listen, not both, and a listening provider with listen alone", () => {
    const jobs = context();
    const make = (target: Record<string, unknown>) =>
      jobs.remoteWorker("media", { ...base, ...target } as never);
    expect(() =>
      make({
        provider: reverse.provider,
        url: "https://a.example.com",
        listen: "memory://x",
      }),
    ).toThrow(/takes a url .* or listen .*, not both/);
    expect(() =>
      make({ provider: reverse.provider, url: "https://a.example.com" }),
    ).toThrow(/listens for executors that dial in: give listen/);
    expect(() => make({ listen: "wss://0.0.0.0:8443/jobs" })).toThrow(
      /listen needs a provider whose execute facet listens/,
    );
    expect(() =>
      make({ provider: reverse.provider, listen: "memory://x", sessions: 2 }),
    ).toThrow(/with listen does not take sessions/);
    expect(() =>
      make({
        provider: reverse.provider,
        listen: { url: "memory://x", executors: [] },
      }),
    ).toThrow(/listen.executors must be a list of executor names/);
    expect(() =>
      make({
        provider: reverse.provider,
        listen: { url: "memory://x", tls: { cert: "x" } },
      }),
    ).toThrow(/listen.tls needs key/);
    expect(() =>
      make({
        provider: reverse.provider,
        listen: { url: "memory://x", port: 1 },
      }),
    ).toThrow(/listen does not take port/);
    expect(
      make({ provider: reverse.provider, listen: "memory://x" }),
      "the control: a listening provider with listen",
    ).toBeDefined();
    expect(() =>
      make({ provider: reverse.provider, listen: "memory://x" }),
    ).not.toThrow(ConfigError);
  });

  it("refuses listen on a remote runner, which dials", () => {
    const jobs = context();
    expect(() =>
      jobs.remoteRunner("chat", {
        provider: reverse.provider,
        listen: "memory://x",
        secret: SECRET,
      } as never),
    ).toThrow(/A remote runner dials its executor/);
  });
});
