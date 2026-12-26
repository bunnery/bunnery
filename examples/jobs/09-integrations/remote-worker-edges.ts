/**
 * A remote worker's edges: the addresses and headers it refuses, a secret
 * the executor does not take and its rotation, a job that cannot fit, a
 * batch in one call, a busy executor, and the class form.
 *
 * ```bash
 * bun 09-integrations/remote-worker-edges.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-edges.ts
 * ```
 *
 * - **Refused when it is made**: an `http:` address off loopback (the jobs'
 *   data would travel unencrypted), credentials in the URL, a protocol
 *   header set by hand. Each is a `ConfigError`, before anything runs.
 * - **A secret the executor does not take** opens the worker's breaker: the
 *   job waits in its claim and is not failed. A list signs with its first
 *   key and accepts any, and each side verifies the other's signature, so a
 *   rotation has three steps: the executor `[current, next]`, then the
 *   workers `[next, current]`, then the executor `[next]`. The waiting job
 *   runs once the first step lands.
 * - **What cannot fit fails at once**: a job whose `timeout` is longer than
 *   the executor's `maxDurationMs`, as an `UnrecoverableJobError`, unretried.
 * - **`batch` and `batchWindow`** send several attempts in one call, up to
 *   the executor's `maxBatch`; each job still has its own outcome.
 * - **A busy executor is waited for**: with `maxConcurrency: 1`, the second
 *   job of a call is turned away `BUSY` and sent again after its
 *   `retry-after`, costing no attempt.
 * - **The class form** is `new RemoteWorker(queue, endpoint, options)`,
 *   what `jobs.remoteWorker()` builds.
 */
import process from "node:process";
import { BunJobs, createDriver, RemoteWorker } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker's edges");

// Each side's key comes from its environment; `openssl rand -base64 48`
// makes one. These are placeholders, at least 32 bytes.
const CURRENT = "example-current-secret-not-a-real-one-01";
const NEXT = "example-next-secret-not-a-real-one-012345";

/** The executor's handlers. */
const handlers = {
  resize: (job: RemoteJob) => `resized ${(job.data as { n: number }).n}`,
  slow: async () => {
    await Bun.sleep(300);
    return "slow done";
  },
};
/** An executor that takes `secret`: four jobs a call, `maxConcurrency` at once. */
const executorWith = (secret: string | string[], maxConcurrency = 4) =>
  createRemoteExecutor({
    secret,
    name: "media-executor",
    maxDurationMs: 5_000,
    maxBatch: 4,
    maxConcurrency,
    handlers,
  });

/** The executor the server answers with now; swapped to rotate. */
let executor = executorWith(NEXT);
/** Each invoke the executor got, by the number of jobs in it. */
const invokes: number[] = [];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    if (request.method === "POST") {
      const body = (await request
        .clone()
        .json()
        .catch(() => ({}))) as { jobs?: unknown[] };
      if (Array.isArray(body.jobs)) invokes.push(body.jobs.length);
    }
    return await executor(request);
  },
});
const url = `http://127.0.0.1:${server.port}/jobs`;

/** The worker's error and info lines. */
const lines: string[] = [];
const namespace = exampleNamespace("remote-worker-edges");
const driver = createDriver(exampleDriver());
const jobs = new BunJobs({
  namespace,
  driver,
  logger: (event) => {
    if (event.level === "error" || event.level === "info")
      lines.push(`${event.level}: ${event.message}`);
  },
});
const queue = jobs.queue("media");
const fast = { pollInterval: 10, maxBlock: 20 } as const;

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

const workers: { close: () => Promise<void> }[] = [];
try {
  /* ---------------------------------------------------------------- */
  step("1. Refused when it is made");

  await checkRejects(
    "http: off loopback",
    () =>
      jobs.remoteWorker("media", {
        url: "http://media.example.com/jobs",
        secret: NEXT,
      }),
    { name: "ConfigError", message: /unless it is a loopback address/ },
  );
  await checkRejects(
    "credentials in the URL",
    () =>
      jobs.remoteWorker("media", {
        url: "https://user:pass@media.example.com/jobs",
        secret: NEXT,
      }),
    { name: "ConfigError" },
  );
  await checkRejects(
    "a protocol header set by hand",
    () =>
      jobs.remoteWorker("media", {
        url: "https://media.example.com/jobs",
        secret: NEXT,
        headers: { "bun-jobs-signature": "mine" },
      }),
    { name: "ConfigError" },
  );

  /* ---------------------------------------------------------------- */
  step("2. A secret the executor does not take, then its rotation");

  const old = jobs.remoteWorker("media", { url, secret: CURRENT }, fast);
  workers.push(old);
  void old.run();
  const waiting = await queue.add("resize", { n: 1 }, { attempts: 1 });
  await waitFor("the breaker's alert", () =>
    lines.some((line) => line.startsWith("error: ")),
  );
  show(
    "alert",
    lines.find((line) => line.startsWith("error: ")),
  );
  const held = (await queue.getJob(waiting.id))!;
  checkEqual(
    "the job waits in its claim: active, not failed",
    [held.state, held.failedReason],
    ["active", null],
  );
  // A rotation, first step: the executor takes NEXT as well, and still
  // signs its answers with CURRENT, which every worker can verify.
  executor = executorWith([CURRENT, NEXT]);
  const resumed = await settled(waiting.id, "completed");
  checkEqual(
    "it ran once the executor took the secret, on its first attempt",
    [resumed.returnValue, resumed.attemptsMade],
    ["resized 1", 1],
  );
  check(
    "and the end of the outage was logged",
    lines.some((line) => line.includes("answers again")),
    lines,
  );
  await old.close();

  /* ---------------------------------------------------------------- */
  step("3. The class form, and a job longer than the executor lets one run");

  // Second step: the workers sign with NEXT and still verify CURRENT.
  const next = new RemoteWorker(
    "media",
    { url, secret: [NEXT, CURRENT], batch: 4, batchWindow: 100 },
    {
      namespace,
      // The same driver: on the memory backend, another instance is another store.
      driver,
      concurrency: 4,
      ...fast,
    },
  );
  workers.push(next);
  void next.run();
  const long = await queue.add(
    "resize",
    { n: 2 },
    { attempts: 3, timeout: 60_000 },
  );
  const refused = await settled(long.id, "dead");
  show("its reason", refused.failedReason?.message);
  checkEqual(
    "dead at its first attempt, an UnrecoverableJobError",
    [refused.attemptsMade, refused.failedReason?.name],
    [1, "UnrecoverableJobError"],
  );
  checkEqual(
    "new RemoteWorker() is the worker jobs.remoteWorker() builds",
    [next.target.kind, next.target.remote?.name],
    ["endpoint", "media-executor"],
  );

  // Last step: the executor drops CURRENT and signs with NEXT, which the
  // workers already take.
  executor = executorWith(NEXT);

  /* ---------------------------------------------------------------- */
  step("4. batch: four attempts in one call, each with its own outcome");

  invokes.length = 0;
  const four = await queue.addBulk(
    [3, 4, 5, 6].map((n) => ({ name: "resize", data: { n } })),
  );
  const results = await Promise.all(
    four.map(async (job) => (await settled(job.id, "completed")).returnValue),
  );
  checkEqual("each its own result", results, [
    "resized 3",
    "resized 4",
    "resized 5",
    "resized 6",
  ]);
  show("jobs per call", invokes);
  checkEqual("one call carried all four", invokes, [4]);

  /* ---------------------------------------------------------------- */
  step("5. A busy executor (maxConcurrency 1): waited for, no attempt spent");

  executor = executorWith(NEXT, 1);
  invokes.length = 0;
  const pair = await queue.addBulk([
    { name: "slow", data: {}, opts: { attempts: 1 } },
    { name: "slow", data: {}, opts: { attempts: 1 } },
  ]);
  const both = await Promise.all(
    pair.map((job) => settled(job.id, "completed")),
  );
  checkEqual(
    "both completed, each on its first and only attempt",
    both.map((job) => [job.returnValue, job.attemptsMade]),
    [
      ["slow done", 1],
      ["slow done", 1],
    ],
  );
  show("jobs per call", invokes);
  check(
    "the one turned away BUSY was sent again",
    invokes.length >= 2,
    invokes,
  );
} finally {
  for (const worker of workers) await worker.close();
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
