import type { LogEvent } from "@bunnery/common";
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
import { createRemoteExecutor } from "../../lib/remote";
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
  options: { maxDurationMs?: number } = {},
) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "test-executor",
    ...(options.maxDurationMs === undefined
      ? {}
      : { maxDurationMs: options.maxDurationMs }),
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
            jobs?: { delivery?: number }[];
          };
          entry.op = body.op;
          entry.delivery = body.jobs?.[0]?.delivery;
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

/** A fast-polling remote worker of `media`, running. */
function remote(jobs: BunJobs, url: string, secret: string = SECRET) {
  const worker = jobs.remoteWorker(
    "media",
    { url, secret, transportRetry: { attempts: 3, maxDelay: 20 } },
    { pollInterval: 5, maxBlock: 10, lockDuration: 2_000 },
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
        jobs: { idempotencyKey: string }[];
      };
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
        batch: 5,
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
