/**
 * A remote worker asking its executor what became of an attempt: a job the
 * executor cannot accept refused up front, a long run confirmed through the
 * attempt status (`heartbeat.acceptTimeoutMs`), and an attempt the executor
 * confirmed and then lost to a restart.
 *
 * ```bash
 * bun 09-integrations/remote-worker-status.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-status.ts
 * ```
 *
 * - **What cannot fit is refused up front**: a request larger than the
 *   executor's `maxBodyBytes` (it says so in its handshake) fails with
 *   `RemoteMessageTooLargeError` without being sent, and is not retried.
 * - **`heartbeat.acceptTimeoutMs`**: on the plain `"http"` binding, once that
 *   long has passed with no answer, the worker asks the executor's attempt
 *   status whether it started the job. An executor that keeps outcomes (the default, in memory)
 *   advertises it.
 * - **An attempt the executor started and then lost fails, and counts**: when
 *   the executor had confirmed the job and later has no record of it (it
 *   restarted mid-run), the attempt fails with `RemoteAttemptLostError` and
 *   retries per the job's `attempts`.
 */
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteContext, RemoteJob } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Attempt status: refused up front, confirmed, lost");

// A placeholder, at least 32 bytes; a real one comes from the environment.
const SECRET = "example-remote-secret-not-a-real-one-0003";

/** How many times each job ran, by job id. */
const runs = new Map<string, number>();
const handlers = {
  upload: (job: RemoteJob) => {
    runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
    return "stored";
  },
  render: async (job: RemoteJob, ctx: RemoteContext) => {
    runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
    await new Promise<void>((resolve) => {
      ctx.signal.addEventListener("abort", () => resolve(), { once: true });
      setTimeout(resolve, 600);
    });
    return "rendered";
  },
};
/** A fresh executor instance: a restart loses what it kept in memory. */
const fresh = () =>
  createRemoteExecutor({
    secret: SECRET,
    name: "render-executor",
    handlers,
    maxBodyBytes: 4096,
  });

let instance = fresh();
/** Each POST's `op`, in order. */
const ops: string[] = [];
/** Set to restart the executor as the running invoke answers. */
let restartOnAnswer = false;

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    let op = "";
    if (request.method === "POST") {
      const body = (await request
        .clone()
        .json()
        .catch(() => ({}))) as { op?: string };
      op = body.op ?? "";
      ops.push(op);
    }
    const answer = await instance(request);
    if (op === "invoke" && restartOnAnswer) {
      // The executor restarts before its answer leaves: the answer is lost,
      // and the new process has no record of the attempt.
      restartOnAnswer = false;
      instance = fresh();
      return new Response("bad gateway", { status: 502 });
    }
    return answer;
  },
});

const namespace = exampleNamespace("remote-worker-status");
const jobs = new BunJobs({
  namespace,
  driver: createDriver(exampleDriver()),
  logger: () => {},
});
const worker = jobs.remoteWorker(
  "render",
  {
    url: `http://127.0.0.1:${server.port}/jobs`,
    secret: SECRET,
    // Plain HTTP: here the restart replaces the invoke's answer with a 502
    // before the stream's first frame, so under "http-stream" nothing would
    // have confirmed the attempt and it would be sent again within the same
    // attempt; a stream cut after its `accepted` frame fails as
    // RemoteAttemptLostError just the same.
    binding: "http",
    heartbeat: { acceptTimeoutMs: 100 },
    transportRetry: { attempts: 3, maxDelay: 50 },
  },
  { pollInterval: 10, maxBlock: 20 },
);
void worker.run();
const queue = jobs.queue("render");

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

try {
  /* ---------------------------------------------------------------- */
  step("1. larger than the executor takes: refused before it is sent");

  const big = await queue.add("upload", { blob: "x".repeat(10_000) });
  const refused = await settled(big.id, "dead");
  show("its reason", refused.failedReason?.message);
  checkEqual(
    "RemoteMessageTooLargeError, one attempt, never run",
    [refused.failedReason?.name, refused.attemptsMade, runs.get(big.id)],
    ["RemoteMessageTooLargeError", 1, undefined],
  );

  /* ---------------------------------------------------------------- */
  step("2. acceptTimeoutMs: a long run confirmed while it runs");

  ops.length = 0;
  const long = await queue.add("render", {});
  const rendered = await settled(long.id, "completed");
  show("the worker's requests", ops);
  checkEqual(
    "asked the attempt status while waiting, and completed once",
    [ops.includes("status"), rendered.returnValue, runs.get(long.id)],
    [true, "rendered", 1],
  );

  /* ---------------------------------------------------------------- */
  step("3. confirmed, then lost to a restart: RemoteAttemptLostError");

  ops.length = 0;
  restartOnAnswer = true;
  const lost = await queue.add("render", {}, { attempts: 2, backoff: 0 });
  const done = await settled(lost.id, "completed");
  show("the worker's requests", ops);
  // The record keeps each failed attempt's error, oldest first.
  const [firstFailure] = (await queue.getJob(lost.id))?.stacktrace ?? [];
  show("the first attempt's failure", firstFailure?.message);
  checkEqual(
    "the first attempt failed and counted, the second ran on the new process",
    [done.attemptsMade, runs.get(lost.id), done.returnValue],
    [2, 2, "rendered"],
  );
  checkEqual(
    "it failed as RemoteAttemptLostError",
    firstFailure?.name,
    "RemoteAttemptLostError",
  );
} finally {
  await worker.close();
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
