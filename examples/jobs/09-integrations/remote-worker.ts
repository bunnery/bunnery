/**
 * A worker whose jobs run on a remote executor: the worker keeps the queue,
 * the executor runs the handlers.
 *
 * ```bash
 * bun 09-integrations/remote-worker.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker.ts
 * ```
 *
 * `jobs.remoteWorker(queue, { url, secret })` claims each job as any worker
 * does, renews its lease for the whole call, and sends the attempt to
 * `createRemoteExecutor()` as one signed request. The executor (a serverless
 * function, a container service, any process that answers HTTP) runs the
 * handler for the job's name and answers with the outcome, its log lines and
 * its progress, which the worker writes. The executor needs no access to the
 * queue's store.
 *
 * Each attempt goes with an idempotency key, the same on every delivery of
 * that attempt, so an executor with a store answers a redelivery from it
 * without running the job twice. The key holds the job's `createdAt`, so a
 * job added again under a finished job's id is a job of its own, and how
 * many times `retry()` numbered its attempts from 0 again, so a retried job
 * runs rather than getting its earlier failure back.
 *
 * Here both ends run in this process, the executor on `Bun.serve` behind a
 * small switch that can make it answer 404, the way a misrouted deployment
 * would.
 */
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker");

// Both ends hold the same key, at least 32 bytes. A real one comes from the
// environment of each side: `openssl rand -base64 48` makes one.
const secret = "example-secret-not-a-real-one-0123456789";

// --- the executor: anywhere that serves HTTP -------------------------------

/** How many times `upload` has run: its first run fails. */
let uploads = 0;

const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  handlers: {
    resize: async (job) => {
      const { width } = job.data as { width: number };
      await job.log(`resizing to ${width}px`);
      await job.updateProgress(100);
      return { width, bytes: width * 12 };
    },
    flaky: async (job) => {
      if (job.attemptsMade === 1) {
        // 1-based: the first attempt
        throw new Error("the image store timed out");
      }
      return "stored";
    },
    upload: async () => {
      uploads += 1;
      if (uploads === 1) {
        throw new Error("the bucket was full");
      }
      return "uploaded";
    },
  },
});

/** While true, the route answers 404, as a misrouted deployment would. */
let misrouted = false;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) =>
    misrouted && request.method === "POST"
      ? new Response("Not Found", { status: 404 })
      : await executor(request),
});
const url = `http://127.0.0.1:${server.port}/jobs`; // http: to loopback only

// --- the worker: beside the store ------------------------------------------

/** The error lines the worker logged: the breaker's alert is one. */
const alerts: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "error") {
      alerts.push(event.message);
    }
  },
});
const queue = jobs.queue("media");
const worker = jobs.remoteWorker(
  "media",
  { url, secret },
  { pollInterval: 10, maxBlock: 20 },
);
void worker.run();

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

try {
  step("1. A job runs on the executor; its result, log and progress come back");
  const resize = await queue.add("resize", { width: 640 });
  const done = await settled(resize.id, "completed");
  show("resize", { returnValue: done.returnValue, progress: done.progress });
  checkEqual("the handler's result is the job's", done.returnValue, {
    width: 640,
    bytes: 7680,
  });
  checkEqual("its progress was written", done.progress, 100);
  checkEqual(
    "its log line was written",
    (await queue.getJobLogs(resize.id)).logs,
    ["resizing to 640px"],
  );

  step("2. A thrown error retries per the job's attempts");
  const flaky = await queue.add("flaky", {}, { attempts: 3, backoff: 10 });
  const stored = await settled(flaky.id, "completed");
  checkEqual("it completed on its second attempt", stored.attemptsMade, 2);

  step("3. A name the executor has no handler for fails at once");
  const unknown = await queue.add("transcode", {}, { attempts: 5 });
  const dead = await settled(unknown.id, "dead");
  checkEqual(
    "dead at its first attempt, a HandlerNotFoundError",
    [dead.attemptsMade, dead.failedReason?.name],
    [1, "HandlerNotFoundError"],
  );

  step("4. A misrouted executor fails no job: it waits in its claim");
  misrouted = true;
  const waiting = await queue.add("resize", { width: 320 }, { attempts: 1 });
  await waitFor("the breaker's alert", () => alerts.length > 0);
  show("alert", alerts[0]);
  const held = (await queue.getJob(waiting.id))!;
  checkEqual(
    "still active, on its first attempt, not failed",
    [held.state, held.attemptsMade, held.failedReason],
    ["active", 1, null],
  );
  misrouted = false;
  const resumed = await settled(waiting.id, "completed");
  checkEqual("it completed once the route came back", resumed.attemptsMade, 1);
  checkEqual("one alert for the whole outage", alerts.length, 1);

  step("5. The worker's record says where its jobs run");
  show("target", worker.target);
  check(
    "kind endpoint, the executor's name and protocol",
    worker.target.kind === "endpoint" &&
      worker.target.processor === "remote" &&
      worker.target.remote?.name === "media-executor" &&
      worker.target.remote.protocol === 1,
    worker.target,
  );

  step("6. A job added again under a finished job's id runs again");
  // The worker's idempotency key carries the job's createdAt, so the
  // executor tells the new job from the one it remembers.
  const first = await queue.add("resize", { width: 200 }, { jobId: "thumb-1" });
  await settled(first.id, "completed");
  await queue.remove("thumb-1");
  await Bun.sleep(2); // a later millisecond: the new job's createdAt is its own
  await queue.add("resize", { width: 800 }, { jobId: "thumb-1" });
  const again = await settled("thumb-1", "completed");
  checkEqual(
    "the new job's own result, not the earlier one's",
    again.returnValue,
    { width: 800, bytes: 9600 },
  );

  step("7. A retried job runs again, rather than replaying its failure");
  // `retry()` (the jobs UI's Retry) numbers the attempts from 0 again; the key
  // counts those restarts, so the executor runs the handler again.
  const upload = await queue.add("upload", {}, { attempts: 1 });
  const buried = await settled(upload.id, "dead");
  show("failed with", buried.failedReason?.message);
  check("retry() moved it back to waiting", await queue.retry(upload.id));
  const retried = await settled(upload.id, "completed");
  checkEqual(
    "the retry ran the handler again",
    retried.returnValue,
    "uploaded",
  );
  checkEqual("the handler ran twice", uploads, 2);
} finally {
  await worker.close();
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
