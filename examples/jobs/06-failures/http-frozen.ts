/**
 * A remote executor frozen mid-job, over the `http` binding: nothing tells
 * the worker, so the attempt ends at the job's `timeout`.
 *
 * ```bash
 * bun 06-failures/http-frozen.ts
 * EXAMPLE_DRIVER=sqlite bun 06-failures/http-frozen.ts
 * ```
 *
 * A process stopped with `SIGSTOP` (a paused container, a VM frozen for a
 * snapshot, a debugger) keeps its port, and the kernel still accepts
 * connections to it, but it answers nothing. Over `http` each attempt is one
 * request answered when the job ends, so the connection is silent the whole
 * time whether the executor is working or frozen: the worker cannot tell the
 * two apart. The attempt is held until the job's `timeout` (or, for a job
 * with none, the executor's `maxDurationMs`, 5 minutes by default), and then
 * fails and retries like any timed-out attempt.
 *
 * So every remote job over `http` gets a `timeout`. To find a frozen
 * executor in seconds instead, use `http-stream`, whose heartbeats stop:
 * `http-stream-frozen.ts`.
 *
 * The executor runs in a process of its own (`helpers/remote-executor-process.ts`),
 * so it can be frozen.
 */
import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { spawnExecutor } from "./helpers/spawn-executor";

title("A frozen remote executor, over http");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** The job's time limit: the only thing that ends an attempt over `http`. */
const TIMEOUT = 2_000;

const executor = await spawnExecutor({ name: "render-1", secret });
const jobs = new BunJobs({
  namespace: exampleNamespace("http-frozen"),
  driver: exampleDriver(),
});
const worker = jobs.remoteWorker(
  "render",
  { url: executor.url, secret, binding: "http" },
  { pollInterval: 10 },
);
void worker.run();
const queue = jobs.queue("render");

/** A job's stored record. */
async function record(id: string) {
  return (await queue.getJob(id))!;
}

/** Waits until the executor has started job `id`. */
async function started(id: string) {
  await waitFor(`job ${id} to start on the executor`, () =>
    executor.ran.some((entry) => entry.ran === id),
  );
}

try {
  step(
    "1. The control: an executor that is not frozen answers within the time limit",
  );
  const control = await queue.add(
    "render",
    { ms: 500 },
    { timeout: TIMEOUT, attempts: 1 },
  );
  await waitFor("the control job to complete", async () => {
    return (await record(control.id)).state === "completed";
  });
  checkEqual(
    "it completed, with the executor's answer",
    (await record(control.id)).returnValue,
    { by: "render-1" },
  );

  step("2. Frozen mid-job: the worker hears nothing, and waits");
  const job = await queue.add(
    "render",
    { ms: 500 },
    { timeout: TIMEOUT, attempts: 1 },
  );
  await started(job.id);
  executor.freeze();
  show("executor frozen with SIGSTOP", { job: job.id });
  // Its 500 ms of work would be long done; over http the worker cannot know.
  await Bun.sleep(TIMEOUT / 2);
  checkEqual(
    "half the time limit later the attempt is still held",
    (await record(job.id)).state,
    "active",
  );

  step("3. The job's timeout ends the attempt");
  await waitFor("the attempt to end", async () => {
    return (await record(job.id)).state === "dead";
  });
  const dead = await record(job.id);
  // The time limit runs from the attempt's start, not from the freeze.
  const held = dead.finishedOn! - dead.processedOn!;
  show("the attempt ended", {
    after: `${held} ms`,
    error: `${dead.failedReason?.name}: ${dead.failedReason?.message}`,
  });
  check("not before the time limit", held >= TIMEOUT - 50, { held, TIMEOUT });
  checkEqual(
    "it failed as a timed-out attempt, and counted",
    [dead.failedReason?.name, dead.attemptsMade],
    ["JobTimeoutError", 1],
  );

  step("4. Thawed, the executor works again");
  executor.thaw();
  const after = await queue.add(
    "render",
    { ms: 100 },
    { timeout: TIMEOUT, attempts: 1 },
  );
  await waitFor("the job after the thaw to complete", async () => {
    return (await record(after.id)).state === "completed";
  });
  checkEqual("it completed there", (await record(after.id)).returnValue, {
    by: "render-1",
  });
} finally {
  await worker.close({ force: true });
  await jobs.purge();
  await jobs.close();
  await executor.kill();
}

summary();
process.exit(process.exitCode ?? 0);
