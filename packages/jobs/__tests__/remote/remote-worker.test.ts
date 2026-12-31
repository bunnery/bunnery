import type { LogEvent } from "@bunnery/common";
import type { RemoteEndpointTarget } from "../../lib/index";
import type { RemoteJobHandler } from "../../lib/remote";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { toWorkerDto } from "../../lib/api/serialize";
import {
  BunJobs,
  BunQueueWorker,
  ConfigError,
  HandlerNotFoundError,
  MemoryDriver,
  RemoteWorker,
  UnrecoverableJobError,
} from "../../lib/index";
import { writeWorkerConfig } from "../../lib/queue/workerControl";
import { createRemoteExecutor, signEnvelope } from "../../lib/remote";
import { testNamespace, waitFor } from "../helpers";
import { SECRET, WRONG_SECRET } from "../helpers/remoteExecutor";

/**
 * A worker whose attempts run on a remote executor over HTTP: the reference
 * executor behind a programmable proxy on port 0, a memory driver, and the
 * worker's own claim, lease and outcome.
 */

/** What the proxy in front of the executor does with a request, first. */
type Answer = (
  request: Request,
) => Response | undefined | Promise<Response | undefined>;

/** A request the proxy saw: its method and, for a POST, the envelope's op. */
interface Seen {
  method: string;
  op?: string;
  delivery?: number;
  /** The job ids a POST names. */
  jobs?: string[];
}

/** What each test starts, so `afterEach` ends it. */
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

/**
 * The reference executor with `handlers`, behind a proxy whose answer, when
 * set, replies first. Returns its URL, what it saw, and a setter for it.
 */
function executor(
  handlers: Record<string, RemoteJobHandler>,
  options: {
    maxDurationMs?: number;
    maxBatch?: number;
    maxConcurrency?: number;
    idempotencyTtl?: number;
  } = {},
) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "test-executor",
    ...options,
  });
  const seen: Seen[] = [];
  let answer: Answer | undefined;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const entry: Seen = { method: request.method };
      if (request.method === "POST") {
        try {
          const body = (await request.clone().json()) as {
            op?: string;
            jobs?: { delivery?: number; id?: string; job?: string }[];
          };
          entry.op = body.op;
          entry.delivery = body.jobs?.[0]?.delivery;
          entry.jobs = body.jobs?.map((job) => job.id ?? job.job ?? "");
        } catch {
          // Not JSON: the proxy only records it.
        }
      }
      seen.push(entry);
      const early = await answer?.(request);
      return early ?? (await handle(request));
    },
  });
  open.servers.push(server);
  return {
    url: `http://127.0.0.1:${server.port}/jobs`,
    seen,
    invokes: () => seen.filter((entry) => entry.op === "invoke"),
    statuses: () => seen.filter((entry) => entry.op === "status"),
    setAnswer: (next: Answer | undefined) => {
      answer = next;
    },
    handle,
  };
}

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rw"),
    driver: new MemoryDriver(),
    logger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/**
 * A fast-polling remote worker of `media`, running. The canary and the
 * readiness question are off unless `extra.health` says otherwise, so what
 * the proxy sees is the attempts' own traffic; remote-health.test.ts covers
 * them.
 */
function remote(
  jobs: BunJobs,
  url: string,
  secret: string = SECRET,
  extra: Partial<RemoteEndpointTarget> = {},
  options: { concurrency?: number; control?: boolean } = {},
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      url,
      secret,
      binding: "http",
      transportRetry: { attempts: 3, maxDelay: 20 },
      health: { canary: false, readinessIntervalMs: 0 },
      ...extra,
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 2_000, ...options },
  );
  void worker.run();
  return worker;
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
    timeout: 5_000,
    message: async () =>
      `job ${id} never reached ${state}: ${JSON.stringify(await stored(jobs, id))}`,
  });
  return await stored(jobs, id);
}

/** The error lines a test logger saw. */
function errors(events: LogEvent[]): string[] {
  return events
    .filter((event) => event.level === "error")
    .map((event) => event.message);
}

describe("RemoteWorker over http", () => {
  it("runs a job on the executor and records its result, log and progress", async () => {
    const remoteExecutor = executor({
      resize: async (job) => {
        await job.log(`resizing ${(job.data as { url: string }).url}`);
        await job.updateProgress(100);
        return { bytes: 20_481 };
      },
    });
    const jobs = context();
    const worker = remote(jobs, remoteExecutor.url);
    expect(worker).toBeInstanceOf(RemoteWorker);
    expect(worker).toBeInstanceOf(BunQueueWorker);

    const job = await jobs
      .queue("media")
      .add("resize", { url: "https://cdn.example.com/a.png" });
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toEqual({ bytes: 20_481 });
    expect(record.progress).toBe(100);
    expect(record.attemptsMade).toBe(1);
    const { logs } = await jobs.queue("media").getJobLogs(job.id);
    expect(logs).toContain("resizing https://cdn.example.com/a.png");

    // One handshake and one signed invoke.
    expect(remoteExecutor.seen.map((entry) => entry.method)).toEqual([
      "GET",
      "POST",
    ]);
    expect(remoteExecutor.invokes()[0]?.delivery).toBe(1);

    // The live record says where it ran, and what the executor said.
    expect(worker.target).toMatchObject({
      kind: "endpoint",
      processor: "remote",
      endpoint: new URL(remoteExecutor.url).origin,
      remote: {
        binding: "http",
        name: "test-executor",
        protocol: 1,
        names: ["resize"],
        failures: 0,
      },
    });
    expect(worker.target.remote?.lastSeenAt).toBeGreaterThan(0);
  });

  it("retries a failed outcome per the job's attempts", async () => {
    let calls = 0;
    const remoteExecutor = executor({
      flaky: async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error("upstream returned 503");
        }
        return "ok";
      },
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("flaky", {}, { attempts: 3, backoff: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(2);
    expect(record.stacktrace[0]?.message).toBe("upstream returned 503");
  });

  it("ends the job at once on a fatal outcome", async () => {
    const remoteExecutor = executor({
      fatal: async () => {
        throw new UnrecoverableJobError("never going to work");
      },
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("fatal", {}, { attempts: 5, backoff: 1 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.attemptsMade).toBe(1);
    expect(record.failedReason?.message).toBe("never going to work");
  });

  it("fails a name the executor does not run with HandlerNotFoundError, sending no invoke", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("transcode", {}, { attempts: 5, backoff: 1 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.attemptsMade).toBe(1);
    expect(record.failedReason?.name).toBe("HandlerNotFoundError");
    expect(remoteExecutor.invokes()).toHaveLength(0);
  });

  it("retries a transport failure inside the attempt, with the same idempotency key", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    let failures = 0;
    const keys: string[] = [];
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      const body = (await request.clone().json()) as {
        op: string;
        jobs: { idempotencyKey: string }[];
      };
      if (body.op !== "invoke") {
        // The worker asks what became of the attempt after each 502.
        return undefined;
      }
      keys.push(body.jobs[0].idempotencyKey);
      if (failures < 2) {
        failures += 1;
        return new Response("down for a moment", { status: 502 });
      }
      return undefined;
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(remoteExecutor.invokes().map((entry) => entry.delivery)).toEqual([
      1, 2, 3,
    ]);
    expect(new Set(keys).size).toBe(1);
  });

  it("fails the attempt once its transport tries are used up", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    remoteExecutor.setAnswer((request) =>
      request.method === "POST"
        ? new Response("broken", { status: 500 })
        : undefined,
    );
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("resize", {}, { attempts: 1, backoff: 1 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.failedReason?.name).toBe("RemoteEndpointError");
    expect(record.failedReason?.message).toContain("it answered 500");
    expect(remoteExecutor.invokes()).toHaveLength(3);
  });

  for (const [status, label] of [
    [404, "a missing route"],
    [405, "a wrong method"],
    [401, "a refused signature"],
  ] as const) {
    it(`waits in the claim on ${label} (${status}), alerts once, and resumes`, async () => {
      const remoteExecutor = executor({ resize: async () => "ok" });
      remoteExecutor.setAnswer((request) =>
        request.method === "POST"
          ? Response.json({ code: "NOPE" }, { status })
          : undefined,
      );
      const { logger, events } = createTestLogger();
      const jobs = context(logger);
      remote(jobs, remoteExecutor.url);
      const job = await jobs
        .queue("media")
        .add("resize", {}, { attempts: 1, backoff: 1 });

      await waitFor(() => remoteExecutor.invokes().length >= 1, {
        timeout: 5_000,
      });
      // The breaker's first cooldown is 1s: its probe (a handshake, which
      // passes here) lets one more invoke through, refused again.
      await waitFor(() => remoteExecutor.invokes().length >= 2, {
        timeout: 3_000,
      });
      await Bun.sleep(300);
      let record = await stored(jobs, job.id);
      expect(record.state).toBe("active");
      expect(record.attemptsMade).toBe(1);
      expect(record.failedReason).toBeNull();
      // A refusal is not retried at once: the next invoke waits for the
      // breaker, whose cooldown has doubled.
      expect(remoteExecutor.invokes()).toHaveLength(2);
      // One alert for the whole outage, not one per probe.
      expect(
        errors(events).filter((line) => line.includes("cannot be used")),
      ).toHaveLength(1);

      // The route comes back: the waiting attempt goes through, and the
      // end of the outage is said once.
      remoteExecutor.setAnswer(undefined);
      record = await settles(jobs, job.id, "completed");
      expect(record.attemptsMade).toBe(1);
      expect(
        events.filter(
          (event) =>
            event.level === "info" && event.message.includes("answers again"),
        ),
      ).toHaveLength(1);
    }, 15_000);
  }

  it("does not trust an answer whose signature does not verify", async () => {
    const remoteExecutor = executor({ resize: async () => ({ paid: false }) });
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      const real = await remoteExecutor.handle(request);
      const text = (await real.text()).replace('"paid":false', '"paid":true');
      return new Response(text, { status: real.status, headers: real.headers });
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => errors(events).length > 0, { timeout: 5_000 });
    const record = await stored(jobs, job.id);
    expect(record.state).toBe("active");
    expect(record.returnValue).toBeNull();
    expect(errors(events)[0]).toContain("signature does not verify");
  });

  it("waits, failing nothing, when the two sides do not share the key", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, remoteExecutor.url, WRONG_SECRET);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => errors(events).length > 0, { timeout: 5_000 });
    expect(errors(events)[0]).toContain(
      "did not accept the worker's signature",
    );
    const record = await stored(jobs, job.id);
    expect(record.state).toBe("active");
    expect(record.failedReason).toBeNull();
    expect(remoteExecutor.invokes()).toHaveLength(0);
  });

  it("refuses a job whose timeout is longer than one invoke may run", async () => {
    const remoteExecutor = executor(
      { resize: async () => "ok" },
      { maxDurationMs: 1_000 },
    );
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs
      .queue("media")
      .add("resize", {}, { attempts: 3, timeout: 5_000 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.attemptsMade).toBe(1);
    expect(record.failedReason?.message).toContain("longer than the 1000ms");
    expect(remoteExecutor.invokes()).toHaveLength(0);
  });

  it("serves the executor's address only with exposeEndpoints", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    const jobs = context();
    const worker = remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    const info = {
      id: worker.id,
      queue: "media",
      concurrency: 1,
      active: 0,
      state: "running",
      startedAt: Date.now(),
      lastHeartbeat: Date.now(),
      target: worker.target,
    };
    const hidden = toWorkerDto(info as never, { exposeHosts: true });
    expect(hidden.target?.endpoint).toBeUndefined();
    expect(hidden.target?.remote?.binding).toBe("http");
    const shown = toWorkerDto(info as never, {
      exposeHosts: true,
      exposeEndpoints: true,
    });
    expect(shown.target?.endpoint).toBe(new URL(remoteExecutor.url).origin);
  });
});

describe("the idempotency key", () => {
  /** The proxy records each invoke's keys, then lets it through. */
  function keysOf(remoteExecutor: ReturnType<typeof executor>): string[] {
    const keys: string[] = [];
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      keys.push(...invokeKeys(await request.clone().json()));
      return undefined;
    });
    return keys;
  }

  /** The keys of an invoke envelope's jobs; none for anything else. */
  function invokeKeys(body: unknown): string[] {
    if (typeof body !== "object" || body === null || !("op" in body)) {
      return [];
    }
    if (
      body.op !== "invoke" ||
      !("jobs" in body) ||
      !Array.isArray(body.jobs)
    ) {
      return [];
    }
    return body.jobs.flatMap((job: unknown) =>
      typeof job === "object" &&
      job !== null &&
      "idempotencyKey" in job &&
      typeof job.idempotencyKey === "string"
        ? [job.idempotencyKey]
        : [],
    );
  }

  it("runs a job added again under a finished job's id, rather than answering the old result", async () => {
    let runs = 0;
    const remoteExecutor = executor({
      echo: async (job) => {
        runs += 1;
        return job.data;
      },
    });
    const keys = keysOf(remoteExecutor);
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const queue = jobs.queue("media");
    await queue.add("echo", { n: 1 }, { jobId: "same" });
    expect((await settles(jobs, "same", "completed")).returnValue).toEqual({
      n: 1,
    });
    expect(await queue.remove("same")).toBe(true);
    // A later millisecond, so the second job's createdAt is its own.
    await Bun.sleep(2);
    await queue.add("echo", { n: 2 }, { jobId: "same" });
    expect((await settles(jobs, "same", "completed")).returnValue).toEqual({
      n: 2,
    });
    expect(runs).toBe(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("is the job's own across its attempts: its createdAt stays, its attempt moves", async () => {
    let runs = 0;
    const remoteExecutor = executor({
      flaky: async () => {
        runs += 1;
        if (runs === 1) {
          throw new Error("the first attempt fails");
        }
        return "ok";
      },
    });
    const keys = keysOf(remoteExecutor);
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("flaky", {}, { attempts: 2 });
    const record = await settles(jobs, job.id, "completed");
    const stem = `${jobs.namespace}:media:${job.id}:${record.createdAt}:0`;
    expect(keys).toEqual([`${stem}:1`, `${stem}:2`]);
  });

  it("runs a retried job again, rather than answering the failure it replaces", async () => {
    let runs = 0;
    const remoteExecutor = executor({
      flaky: async () => {
        runs += 1;
        if (runs === 1) {
          throw new Error("the first run fails");
        }
        return "ok";
      },
    });
    const keys = keysOf(remoteExecutor);
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const queue = jobs.queue("media");
    const job = await queue.add("flaky", {});
    const failed = await settles(jobs, job.id, "dead");
    // `retry()` numbers the attempts from 0 again, as the jobs UI's Retry does.
    expect(await queue.retry(job.id)).toBe(true);
    expect((await settles(jobs, job.id, "completed")).returnValue).toBe("ok");
    expect(runs).toBe(2);
    const stem = `${jobs.namespace}:media:${job.id}:${failed.createdAt}`;
    expect(keys).toEqual([`${stem}:0:1`, `${stem}:1:1`]);
  });
});

describe("an endpoint target's configuration", () => {
  const jobs = new BunJobs({
    namespace: testNamespace("rwc"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });

  it("refuses http: to anything but a loopback address", () => {
    expect(() =>
      jobs.remoteWorker("media", {
        url: "http://worker.example.com/jobs",
        secret: SECRET,
      }),
    ).toThrow(ConfigError);
  });

  it("refuses credentials in the url, a reserved header and an unknown key", () => {
    expect(() =>
      jobs.remoteWorker("media", {
        url: "https://user:pass@worker.example.com/jobs",
        secret: SECRET,
      }),
    ).toThrow(ConfigError);
    expect(() =>
      jobs.remoteWorker("media", {
        url: "https://worker.example.com/jobs",
        secret: SECRET,
        headers: { "Bun-Jobs-Signature": "forged" },
      }),
    ).toThrow(ConfigError);
    expect(() =>
      jobs.remoteWorker("media", {
        url: "https://worker.example.com/jobs",
        secret: SECRET,
        stream: true,
      } as never),
    ).toThrow(ConfigError);
  });

  it("refuses a processor: the executor's handlers run the jobs", () => {
    expect(
      () =>
        new BunQueueWorker("media", async () => "ok", {
          namespace: "rwc",
          driver: new MemoryDriver(),
          target: {
            kind: "endpoint",
            url: "https://worker.example.com/jobs",
            secret: SECRET,
          },
        }),
    ).toThrow(/takes no processor/);
  });

  it("refuses a missing secret before anything runs", () => {
    expect(() =>
      jobs.remoteWorker("media", {
        url: "https://worker.example.com/jobs",
      } as never),
    ).toThrow(ConfigError);
  });
});

describe("the unrecoverable check, across a boundary", () => {
  it("ends the retries of an error named HandlerNotFoundError that is not an instance", async () => {
    const jobs = context();
    const worker = jobs.worker("media", async () => "unused", {
      pollInterval: 5,
      maxBlock: 10,
      target: () => ({
        name: "rebuilt",
        run: async () => {
          // What a target that rebuilds an error from a wire format throws.
          throw Object.assign(new Error("no handler"), {
            name: "HandlerNotFoundError",
          });
        },
      }),
    });
    void worker.run();
    const job = await jobs
      .queue("media")
      .add("x", {}, { attempts: 5, backoff: 1 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.attemptsMade).toBe(1);
  });

  it("is an UnrecoverableJobError in-process, naming the job", () => {
    const error = new HandlerNotFoundError("x", "no handler for x");
    expect(error).toBeInstanceOf(UnrecoverableJobError);
    expect(error.name).toBe("HandlerNotFoundError");
    expect(error.jobName).toBe("x");
  });
});

/** A signed `invoke-result` answering `request` with `outcomes`, as an executor would sign it. */
async function forged(
  request: Request,
  outcomes: (jobs: { id: string; attempt: number }[]) => unknown[],
): Promise<Response> {
  const body = (await request.clone().json()) as {
    id: string;
    jobs: { id: string; attempt: number }[];
  };
  const text = JSON.stringify({
    v: 1,
    op: "invoke-result",
    id: body.id,
    now: Date.now(),
    outcomes: outcomes(body.jobs),
  });
  return new Response(text, {
    headers: {
      "content-type": "application/json",
      "bun-jobs-signature": await signEnvelope(text, {
        direction: "response",
        secret: SECRET,
      }),
    },
  });
}

describe("batches", () => {
  it("sends the attempts ready together in one invoke, one outcome per job", async () => {
    const remoteExecutor = executor(
      { resize: async (job) => `done ${job.id}` },
      { maxBatch: 10 },
    );
    const jobs = context();
    const queue = jobs.queue("media");
    // Added before the worker runs, so one claim finds all three.
    const added = await Promise.all(
      [1, 2, 3].map(async (n) => await queue.add("resize", { n })),
    );
    remote(
      jobs,
      remoteExecutor.url,
      SECRET,
      { batch: 3, batchWindow: 200 },
      { concurrency: 3 },
    );
    for (const job of added) {
      const record = await settles(jobs, job.id, "completed");
      expect(record.returnValue).toBe(`done ${job.id}`);
      expect(record.attemptsMade).toBe(1);
    }
    const invokes = remoteExecutor.invokes();
    expect(invokes).toHaveLength(1);
    expect(invokes[0]?.jobs?.toSorted()).toEqual(
      added.map((job) => job.id).toSorted(),
    );
  });

  it("sends one job per invoke without batch (the control)", async () => {
    const remoteExecutor = executor(
      { resize: async () => "ok" },
      { maxBatch: 10 },
    );
    const jobs = context();
    const queue = jobs.queue("media");
    const added = await Promise.all(
      [1, 2, 3].map(async (n) => await queue.add("resize", { n })),
    );
    remote(jobs, remoteExecutor.url, SECRET, {}, { concurrency: 3 });
    for (const job of added) {
      await settles(jobs, job.id, "completed");
    }
    expect(remoteExecutor.invokes()).toHaveLength(3);
  });

  it("caps a batch at the executor's maxBatch", async () => {
    const remoteExecutor = executor(
      { resize: async () => "ok" },
      { maxBatch: 2 },
    );
    const jobs = context();
    const queue = jobs.queue("media");
    const added = await Promise.all(
      [1, 2, 3, 4].map(async (n) => await queue.add("resize", { n })),
    );
    remote(
      jobs,
      remoteExecutor.url,
      SECRET,
      { batch: 10, batchWindow: 200 },
      { concurrency: 4 },
    );
    for (const job of added) {
      await settles(jobs, job.id, "completed");
    }
    const sizes = remoteExecutor.invokes().map((entry) => entry.jobs?.length);
    expect(Math.max(...sizes.map((size) => size ?? 0))).toBe(2);
    expect(sizes.reduce((sum, size) => (sum ?? 0) + (size ?? 0), 0)).toBe(4);
  });

  it("settles each job of a batch by its own outcome", async () => {
    const remoteExecutor = executor(
      {
        pick: async (job) => {
          if ((job.data as { fail: boolean }).fail) {
            throw new Error("this one fails");
          }
          return "fine";
        },
      },
      { maxBatch: 10 },
    );
    const jobs = context();
    const queue = jobs.queue("media");
    const good = await queue.add("pick", { fail: false });
    const bad = await queue.add("pick", { fail: true }, { attempts: 1 });
    remote(
      jobs,
      remoteExecutor.url,
      SECRET,
      { batch: 2, batchWindow: 200 },
      { concurrency: 2 },
    );
    expect((await settles(jobs, good.id, "completed")).returnValue).toBe(
      "fine",
    );
    expect((await settles(jobs, bad.id, "dead")).failedReason?.message).toBe(
      "this one fails",
    );
    expect(remoteExecutor.invokes()).toHaveLength(1);
  });
});

describe("the attempt state machine", () => {
  it("waits on a busy executor inside the claim, using no transport try", async () => {
    // Turned away BUSY five times, more than its three transport tries.
    const remoteExecutor = executor({ resize: async () => "ok" });
    let busy = 0;
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST" || busy >= 5) {
        return undefined;
      }
      const op = ((await request.clone().json()) as { op: string }).op;
      if (op !== "invoke") {
        return undefined;
      }
      busy += 1;
      return await forged(request, (sent) =>
        sent.map((job) => ({
          op: "rejected",
          job: job.id,
          attempt: job.attempt,
          code: "BUSY",
          retryAfterMs: 5,
        })),
      );
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(remoteExecutor.invokes()).toHaveLength(6);
  });

  it("waits a busy executor's retry-after no longer than transportRetry.maxDelay", async () => {
    // Turned away BUSY once, asking for a minute: the worker's maxDelay of
    // 20 ms is the longest it waits, so the job completes long before that.
    const remoteExecutor = executor({ resize: async () => "ok" });
    let busy = 0;
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST" || busy >= 1) {
        return undefined;
      }
      const op = ((await request.clone().json()) as { op: string }).op;
      if (op !== "invoke") {
        return undefined;
      }
      busy += 1;
      return await forged(request, (sent) =>
        sent.map((job) => ({
          op: "rejected",
          job: job.id,
          attempt: job.attempt,
          code: "BUSY",
          retryAfterMs: 60_000,
        })),
      );
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(remoteExecutor.invokes()).toHaveLength(2);
  });

  it("ends the attempt at once on a stale fence", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    remoteExecutor.setAnswer((request) =>
      request.method === "POST"
        ? forged(request, (sent) =>
            sent.map((job) => ({
              op: "rejected",
              job: job.id,
              attempt: job.attempt,
              code: "STALE_FENCE",
            })),
          )
        : undefined,
    );
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.failedReason?.name).toBe("RemoteEndpointError");
    expect(record.failedReason?.message).toContain("STALE_FENCE");
    expect(remoteExecutor.invokes()).toHaveLength(1);
  });

  it("settles a lost answer from the executor's record, without running the job again", async () => {
    let runs = 0;
    const remoteExecutor = executor({
      resize: async () => {
        runs += 1;
        return { runs };
      },
    });
    let cut = true;
    remoteExecutor.setAnswer(async (request) => {
      const op =
        request.method === "POST"
          ? ((await request.clone().json()) as { op: string }).op
          : undefined;
      if (op === "invoke" && cut) {
        cut = false;
        // The executor runs it and keeps the outcome; the answer is lost.
        await remoteExecutor.handle(request);
        return new Response("bad gateway", { status: 502 });
      }
      return undefined;
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toEqual({ runs: 1 });
    expect(runs).toBe(1);
    expect(remoteExecutor.invokes()).toHaveLength(1);
    expect(remoteExecutor.statuses()).toHaveLength(1);
  });

  it("sends a lost answer again when the executor keeps no record (the control)", async () => {
    let runs = 0;
    const remoteExecutor = executor(
      {
        resize: async () => {
          runs += 1;
          return { runs };
        },
      },
      { idempotencyTtl: 0 },
    );
    let cut = true;
    remoteExecutor.setAnswer(async (request) => {
      if (request.method === "POST" && cut) {
        cut = false;
        await remoteExecutor.handle(request);
        return new Response("bad gateway", { status: 502 });
      }
      return undefined;
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    // No store, no status: the handler ran twice, which the README says.
    expect(runs).toBe(2);
    expect(remoteExecutor.statuses()).toHaveLength(0);
    expect(remoteExecutor.invokes().map((entry) => entry.delivery)).toEqual([
      1, 2,
    ]);
    expect(record.attemptsMade).toBe(1);
  });

  it("joins an attempt still running after its answer was lost", async () => {
    let runs = 0;
    const remoteExecutor = executor({
      resize: async () => {
        runs += 1;
        await Bun.sleep(400);
        return "ok";
      },
    });
    let cut = true;
    const background: Promise<Response>[] = [];
    remoteExecutor.setAnswer(async (request) => {
      if (request.method === "POST" && cut) {
        cut = false;
        // The executor starts it; the connection is cut at once.
        background.push(remoteExecutor.handle(request));
        await Bun.sleep(50);
        return new Response("bad gateway", { status: 502 });
      }
      return undefined;
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    await Promise.all(background);
    expect(runs).toBe(1);
    expect(record.attemptsMade).toBe(1);
    expect(remoteExecutor.invokes().map((entry) => entry.delivery)).toEqual([
      1, 2,
    ]);
  });

  it("fails an attempt the executor started and then lost with RemoteAttemptLostError", async () => {
    // Two executors behind one proxy: the first starts the attempt and says
    // so; the second, which never saw it, answers the next question, as a
    // restarted instance would.
    const first = executor({
      resize: async () => {
        await Bun.sleep(2_000);
        return "too late";
      },
    });
    const restarted = createRemoteExecutor({
      handlers: { resize: async () => "ok" },
      secret: SECRET,
      name: "test-executor",
    });
    let invokes = 0;
    let statuses = 0;
    const background: Promise<Response>[] = [];
    first.setAnswer(async (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      const op = ((await request.clone().json()) as { op: string }).op;
      if (op === "invoke") {
        invokes += 1;
        if (invokes === 1) {
          background.push(first.handle(request));
          await Bun.sleep(50);
        }
        return new Response("bad gateway", { status: 502 });
      }
      if (op === "status") {
        statuses += 1;
        return statuses === 1 ? undefined : await restarted(request);
      }
      return undefined;
    });
    const jobs = context();
    remote(jobs, first.url);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "dead");
    expect(record.failedReason?.name).toBe("RemoteAttemptLostError");
    expect(record.failedReason?.message).toContain("now has no record of it");
    expect(record.attemptsMade).toBe(1);
    expect(statuses).toBe(2);
    await Promise.allSettled(background);
  });

  it("abandons a request the executor has not started within acceptTimeoutMs, and sends it again", async () => {
    const remoteExecutor = executor({ resize: async () => "ok" });
    let held = true;
    remoteExecutor.setAnswer(async (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      const op = ((await request.clone().json()) as { op: string }).op;
      if (op === "invoke" && held) {
        held = false;
        // A queue in front of the executor that never lets it through.
        await new Promise((resolve) => {
          request.signal.addEventListener("abort", resolve, { once: true });
        });
        return new Response("gone", { status: 504 });
      }
      return undefined;
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url, SECRET, {
      heartbeat: { acceptTimeoutMs: 200 },
      timeout: 4_000,
    });
    const started = Date.now();
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(remoteExecutor.statuses().length).toBeGreaterThanOrEqual(1);
    expect(remoteExecutor.invokes().map((entry) => entry.delivery)).toEqual([
      1, 2,
    ]);
  });

  it("keeps waiting for an attempt the executor confirms it is running", async () => {
    const remoteExecutor = executor({
      slow: async () => {
        await Bun.sleep(700);
        return "ok";
      },
    });
    const jobs = context();
    remote(jobs, remoteExecutor.url, SECRET, {
      heartbeat: { acceptTimeoutMs: 150 },
    });
    const job = await jobs.queue("media").add("slow", {}, { attempts: 1 });
    await settles(jobs, job.id, "completed");
    expect(remoteExecutor.statuses()).toHaveLength(1);
    expect(remoteExecutor.invokes()).toHaveLength(1);
  });
});

describe("the endpoint settings", () => {
  it("reports them for a remote worker, and applies an override in place", async () => {
    const driver = new MemoryDriver();
    const remoteExecutor = executor(
      { resize: async () => "ok" },
      { maxBatch: 4 },
    );
    const jobs = new BunJobs({
      namespace: testNamespace("rwc"),
      driver,
      logger: noopLogger,
    });
    open.jobs.push(jobs);
    const worker = remote(
      jobs,
      remoteExecutor.url,
      SECRET,
      { maxInFlight: 2 },
      { concurrency: 3, control: true },
    );
    await waitFor(() => worker.isRunning, { message: "never started" });
    expect(worker.config.code).toMatchObject({
      endpointMaxInFlight: 2,
      endpointBatch: 1,
    });
    // No timeout in the code, and no handshake yet: the executor's limit.
    expect(worker.config.code.endpointTimeout).toBeUndefined();
    expect(worker.config.derived).toContain("endpointTimeout");

    await jobs.queue("media").add("resize", {});
    await waitFor(() => remoteExecutor.invokes().length === 1, {
      timeout: 5_000,
    });
    // Once the executor has answered, its limit is the code value.
    expect(worker.config.code.endpointTimeout).toBe(
      worker.config.effective.endpointTimeout,
    );

    await writeWorkerConfig(
      driver,
      { ns: jobs.namespace, queue: "media" },
      worker.key,
      { endpointBatch: 3, endpointTimeout: 9_000, endpointMaxInFlight: 5 },
    );
    await worker.syncControl();
    expect(worker.config.effective).toMatchObject({
      endpointBatch: 3,
      endpointTimeout: 9_000,
      endpointMaxInFlight: 5,
    });
    expect(worker.config.overridden).toEqual([
      "endpointMaxInFlight",
      "endpointBatch",
      "endpointTimeout",
    ]);
    expect(worker.control.lastError).toBeUndefined();
  });

  it("are absent from a local worker, which drops an override of one", async () => {
    const driver = new MemoryDriver();
    const jobs = new BunJobs({
      namespace: testNamespace("rwl"),
      driver,
      logger: noopLogger,
    });
    open.jobs.push(jobs);
    const worker = jobs.worker("media", async () => "ok", {
      pollInterval: 5,
      control: true,
    });
    void worker.run();
    await waitFor(() => worker.isRunning, { message: "never started" });
    expect(Object.keys(worker.config.effective)).not.toContain("endpointBatch");
    await writeWorkerConfig(
      driver,
      { ns: jobs.namespace, queue: "media" },
      worker.key,
      { endpointBatch: 3, concurrency: 2 },
    );
    await worker.syncControl();
    expect(worker.config.effective.concurrency).toBe(2);
    expect(worker.config.effective.endpointBatch).toBeUndefined();
    expect(worker.config.overridden).toEqual(["concurrency"]);
    expect(worker.control.lastError?.message).toContain(
      "endpointBatch applies only to a worker whose attempts run on a remote executor",
    );
  });

  it("refuses a bad batch, batchWindow or heartbeat", () => {
    const jobs = context();
    for (const extra of [
      { batch: 0 },
      { batch: 1_001 },
      { batchWindow: -1 },
      { heartbeat: { acceptTimeoutMs: 0 } },
      { heartbeat: { keepaliveMs: 5 } },
    ] as Partial<RemoteEndpointTarget>[]) {
      expect(() =>
        jobs.remoteWorker("media", {
          url: "http://127.0.0.1:1/jobs",
          secret: SECRET,
          ...extra,
        }),
      ).toThrow(ConfigError);
    }
  });
});
