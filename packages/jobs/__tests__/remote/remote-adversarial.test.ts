/**
 * The worker's side of what an untrusted path can do to an attempt, each
 * injected between a real remote worker and the reference executor: an
 * answer signed 400 s ago, an answer that comes after the worker gave up on
 * the attempt, the same invoke delivered twice, and a batch whose answer
 * leaves its third job out. Each case has a control that differs only in
 * the injection, so the case's assertion is known to see the difference.
 */
import type { LogEvent } from "@bunnery/common";
import type { RemoteJobHandler } from "../../lib/remote";
import { createTestLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor, signEnvelope } from "../../lib/remote";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

/** An answer the proxy gives in place of the executor's, or `undefined` to pass it on. */
type Answer = (request: Request) => Promise<Response | undefined>;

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

/** The reference executor behind a proxy whose `answer`, when set, replies instead. */
function executor(
  handlers: Record<string, RemoteJobHandler>,
  options: { maxBatch?: number; idempotencyTtl?: number } = {},
) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "adversarial-executor",
    ...options,
  });
  const ops: string[] = [];
  let answer: Answer | undefined;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method === "POST") {
        const body = (await request
          .clone()
          .json()
          .catch(() => ({}))) as { op?: string };
        ops.push(body.op ?? "");
      }
      return (await answer?.(request)) ?? (await handle(request));
    },
  });
  open.servers.push(server);
  return {
    url: `http://127.0.0.1:${server.port}/jobs`,
    ops,
    handle,
    setAnswer: (next: Answer | undefined) => {
      answer = next;
    },
  };
}

/** A context on a memory driver with a test logger, closed after the test. */
function context() {
  const { logger, events } = createTestLogger();
  const jobs = new BunJobs({
    namespace: testNamespace("adv"),
    driver: new MemoryDriver(),
    logger,
  });
  open.jobs.push(jobs);
  return { jobs, events };
}

/** A fast-polling `http` remote worker of `media`, running. */
function remote(
  jobs: BunJobs,
  url: string,
  extra: { batch?: number; batchWindow?: number } = {},
  options: { concurrency?: number } = {},
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      url,
      secret: SECRET,
      binding: "http",
      transportRetry: { attempts: 3, maxDelay: 20 },
      health: { canary: false, readinessIntervalMs: 0 },
      ...extra,
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000, ...options },
  );
  void worker.run();
  return worker;
}

/** A job's stored record. */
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

/** The error and warn lines a test logger saw. */
function complaints(events: readonly LogEvent[]): string[] {
  return events
    .filter((event) => event.level === "error" || event.level === "warn")
    .map((event) => event.message);
}

/** The executor's real answer, its text re-signed, after `change` edits the body. */
async function resigned(
  real: Response,
  options: {
    now?: number;
    change?: (body: { outcomes: { job: string }[] }) => void;
  } = {},
): Promise<Response> {
  let text = await real.text();
  if (options.change !== undefined) {
    const body = JSON.parse(text) as { outcomes: { job: string }[] };
    options.change(body);
    text = JSON.stringify(body);
  }
  const headers = new Headers(real.headers);
  headers.set(
    "bun-jobs-signature",
    await signEnvelope(text, {
      direction: "response",
      secret: SECRET,
      ...(options.now === undefined ? {} : { now: options.now }),
    }),
  );
  return new Response(text, { status: real.status, headers });
}

/** An answer that re-signs each invoke's real answer as `resigned` does. */
function resigning(
  remoteExecutor: ReturnType<typeof executor>,
  options: Parameters<typeof resigned>[1],
): Answer {
  return async (request) => {
    if (request.method !== "POST") {
      return undefined;
    }
    const op = ((await request.clone().json()) as { op: string }).op;
    if (op !== "invoke") {
      return undefined;
    }
    return await resigned(await remoteExecutor.handle(request), options);
  };
}

describe("an answer signed 400 s ago", () => {
  it("is not trusted: the job is not settled from it, and nothing fails", async () => {
    let runs = 0;
    const remoteExecutor = executor({
      resize: async () => {
        runs += 1;
        return { runs };
      },
    });
    remoteExecutor.setAnswer(
      resigning(remoteExecutor, { now: Date.now() - 400_000 }),
    );
    const { jobs, events } = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => complaints(events).length > 0, { timeout: 5_000 });
    const record = await stored(jobs, job.id);
    expect(record.state).toBe("active");
    expect(record.returnValue).toBeNull();
    expect(record.failedReason).toBeNull();
    expect(complaints(events).join("\n")).toContain("SIGNATURE_TIMESTAMP");
    expect(runs).toBe(1);
    // The attempt waits in its claim for an answer it can trust, so a
    // graceful close would wait out its timeout for it.
    open.jobs.splice(open.jobs.indexOf(jobs), 1);
    await jobs.close({ timeout: 100 });
  });

  it("the control: the same answer signed now settles the job", async () => {
    const remoteExecutor = executor({ resize: async () => ({ ok: true }) });
    remoteExecutor.setAnswer(resigning(remoteExecutor, { now: Date.now() }));
    const { jobs } = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toEqual({ ok: true });
  });
});

describe("an answer that comes after the worker gave up on the attempt", () => {
  /** An executor whose `render` ignores its signal and answers after `ms`. */
  function stubborn(ms: number) {
    let finished = 0;
    const remoteExecutor = executor({
      render: async () => {
        await Bun.sleep(ms);
        finished += 1;
        return { late: true };
      },
    });
    return { remoteExecutor, finished: () => finished };
  }

  it("does not settle it: the timeout's failure stands after the executor answers", async () => {
    const { remoteExecutor, finished } = stubborn(800);
    const { jobs } = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("render", {}, { attempts: 1, timeout: 300 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.failedReason?.name).toBe("JobTimeoutError");
    // The executor finishes its run, and answers a request nobody waits for.
    await waitFor(() => finished() === 1, { timeout: 5_000 });
    await Bun.sleep(200);
    const after = await stored(jobs, job.id);
    expect(after.state).toBe("dead");
    expect(after.returnValue).toBeNull();
    expect(after.failedReason?.name).toBe("JobTimeoutError");
  });

  it("the control: with time enough, the same answer completes it", async () => {
    const { remoteExecutor } = stubborn(300);
    const { jobs } = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("render", {}, { attempts: 1, timeout: 3_000 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toEqual({ late: true });
  });
});

describe("the same invoke delivered twice", () => {
  /**
   * An answer that sends each invoke to the executor twice, and answers with
   * the first delivery's answer. The copy is the same bytes (all a path
   * without the key can replay), or, when `fresh`, the delivery the worker
   * itself would send again: a new request id, `delivery + 1`, signed
   * afresh. It goes at the same time, or once the first is answered when
   * `after`.
   */
  function doubling(
    remoteExecutor: ReturnType<typeof executor>,
    { fresh, after }: { fresh: boolean; after: boolean },
  ): Answer {
    return async (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      const text = await request.clone().text();
      if ((JSON.parse(text) as { op: string }).op !== "invoke") {
        return undefined;
      }
      const headers = new Headers(request.headers);
      let body = text;
      if (fresh) {
        const envelope = JSON.parse(text) as {
          id: string;
          jobs: { delivery: number }[];
        };
        envelope.id = `${envelope.id}-again`;
        for (const entry of envelope.jobs) {
          entry.delivery += 1;
        }
        body = JSON.stringify(envelope);
        headers.set("bun-jobs-id", envelope.id);
        headers.set(
          "bun-jobs-signature",
          await signEnvelope(body, { direction: "request", secret: SECRET }),
        );
      }
      const copy = new Request(request.url, {
        method: "POST",
        headers,
        body,
      });
      if (after) {
        const first = await remoteExecutor.handle(request);
        const text = await first.text();
        await (await remoteExecutor.handle(copy)).text();
        return new Response(text, {
          status: first.status,
          headers: first.headers,
        });
      }
      const [first] = await Promise.all([
        remoteExecutor.handle(request),
        remoteExecutor.handle(copy),
      ]);
      return first;
    };
  }

  /** An executor whose `resize` counts its runs and takes a moment. */
  function counting(options: { idempotencyTtl?: number } = {}) {
    let runs = 0;
    const remoteExecutor = executor(
      {
        resize: async () => {
          runs += 1;
          await Bun.sleep(50);
          return { runs };
        },
      },
      options,
    );
    return { remoteExecutor, runs: () => runs };
  }

  it("runs the job once, byte for byte or signed afresh, at once or after, and settles it once", async () => {
    for (const how of [
      { fresh: false, after: false },
      { fresh: false, after: true },
      { fresh: true, after: false },
      { fresh: true, after: true },
    ]) {
      const label = JSON.stringify(how);
      const { remoteExecutor, runs } = counting();
      remoteExecutor.setAnswer(doubling(remoteExecutor, how));
      const { jobs } = context();
      remote(jobs, remoteExecutor.url);
      const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
      const record = await settles(jobs, job.id, "completed");
      expect(record.attemptsMade, label).toBe(1);
      await Bun.sleep(100);
      expect(runs(), label).toBe(1);
    }
  });

  it("the control: an executor that keeps no record runs a fresh copy sent after twice", async () => {
    const { remoteExecutor, runs } = counting({ idempotencyTtl: 0 });
    remoteExecutor.setAnswer(
      doubling(remoteExecutor, { fresh: true, after: true }),
    );
    const { jobs } = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await settles(jobs, job.id, "completed");
    await Bun.sleep(100);
    expect(runs()).toBe(2);
  });
});

describe("a batch whose answer leaves its third job out", () => {
  /** Three jobs ready together, on an executor that counts each job's runs. */
  async function three(options: { idempotencyTtl?: number } = {}) {
    const runs = new Map<string, number>();
    const remoteExecutor = executor(
      {
        resize: async (job) => {
          runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
          return `done ${job.id}`;
        },
      },
      { maxBatch: 10, ...options },
    );
    const { jobs } = context();
    const queue = jobs.queue("media");
    // Added before the worker runs, so one claim finds all three.
    const added = await Promise.all(
      [1, 2, 3].map(async (n) => await queue.add("resize", { n })),
    );
    let dropped: string | undefined;
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST" || dropped !== undefined) {
        return undefined;
      }
      const op = ((await request.clone().json()) as { op: string }).op;
      if (op !== "invoke") {
        return undefined;
      }
      return await resigned(await remoteExecutor.handle(request), {
        change: (body) => {
          dropped = body.outcomes[2]?.job;
          body.outcomes = body.outcomes.slice(0, 2);
        },
      });
    });
    remote(
      jobs,
      remoteExecutor.url,
      { batch: 3, batchWindow: 200 },
      { concurrency: 3 },
    );
    return { jobs, added, runs, remoteExecutor, dropped: () => dropped };
  }

  it("asks what became of it and settles it from the executor's record, running nothing again", async () => {
    const { jobs, added, runs, remoteExecutor, dropped } = await three();
    for (const job of added) {
      const record = await settles(jobs, job.id, "completed");
      expect(record.returnValue).toBe(`done ${job.id}`);
      expect(record.attemptsMade).toBe(1);
      expect(runs.get(job.id)).toBe(1);
    }
    expect(dropped()).toBeDefined();
    expect(remoteExecutor.ops.filter((op) => op === "invoke")).toHaveLength(1);
    expect(remoteExecutor.ops).toContain("status");
  });

  it("the control: an executor that keeps no record runs the third again", async () => {
    const { jobs, added, runs, dropped } = await three({ idempotencyTtl: 0 });
    for (const job of added) {
      await settles(jobs, job.id, "completed");
    }
    const third = dropped();
    expect(third).toBeDefined();
    expect(runs.get(third!)).toBe(2);
  });
});
