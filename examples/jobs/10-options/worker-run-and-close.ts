/**
 * `await worker.run()` and `close()`: the supervisor pattern, asserted. A
 * process that runs a worker until it is told to stop does
 *
 * ```ts
 * process.on("SIGTERM", () => void worker.close());
 * await worker.run();
 * process.exit(0);
 * ```
 *
 * and that is safe only because `run()` resolves once the close has
 * finished, never while a job is still running.
 *
 * ```bash
 * bun 10-options/worker-run-and-close.ts
 * EXAMPLE_DRIVER=sqlite bun 10-options/worker-run-and-close.ts
 * ```
 *
 * What is checked:
 *
 * 1. A graceful `close()` while a job runs: `run()` waits for the job, and
 *    the job is stored `completed` before `run()` resolves.
 * 2. A graceful close whose `timeout` runs out: the job's signal is aborted,
 *    and `run()` resolves after that, not before.
 * 3. `close({ force: true })`: the job is aborted at once, and `run()`
 *    resolves after it.
 * 4. A second `run()` joining the first waits the same way.
 * 5. `run()` on a closed worker resolves at once.
 */
import { noopLogger } from "@bunnery/common";
import { BunQueue, BunQueueWorker, createDriver } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("run() and close(): the supervisor pattern");

// One driver shared by every queue and worker here.
const driver = createDriver(exampleDriver());
const namespace = exampleNamespace("examples-run-and-close");

/** A promise and the function that settles it. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/** Whether `promise` is still pending after the event loop has turned. */
async function pending(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await Bun.sleep(100);
  return !settled;
}

/**
 * A queue with one job, and a worker for it whose processor is `processor`.
 * Answers once the job is running.
 */
async function running(
  label: string,
  processor: (signal: AbortSignal, order: string[]) => Promise<string>,
) {
  const queue = new BunQueue<{ to: string }, string>(label, {
    namespace,
    driver,
    logger: noopLogger,
  });
  const job = await queue.add("welcome", { to: "ada@example.com" });
  const order: string[] = [];
  const worker = new BunQueueWorker<{ to: string }, string>(
    label,
    async (_job, ctx) => await processor(ctx.signal, order),
    { namespace, driver, logger: noopLogger },
  );
  const active = new Promise<void>((resolve) => {
    worker.once("active", () => resolve());
  });
  const run = worker.run().then(() => {
    order.push("run() resolved");
  });
  await active;
  return { queue, job, worker, run, order };
}

try {
  /* ------------------------------------------------------------------ */
  step("1. A graceful close while a job runs: run() waits for the job");

  const done = gate();
  const graceful = await running("graceful", async (_signal, order) => {
    await done.opened;
    order.push("job finished");
    return "sent";
  });
  const closing = graceful.worker.close();
  check(
    "run() is still waiting while the job runs",
    await pending(graceful.run),
  );
  done.open();
  await graceful.run;
  await closing;
  show("order", graceful.order);
  checkEqual("the job finished first, then run() resolved", graceful.order, [
    "job finished",
    "run() resolved",
  ]);
  const stored = await graceful.queue.getJob(graceful.job.id);
  checkEqual(
    "the job is stored completed, with its result",
    [stored?.state, stored?.returnValue],
    ["completed", "sent"],
  );
  checkEqual(
    "the worker is no longer running",
    graceful.worker.isRunning,
    false,
  );
  await graceful.queue.close();

  /* ------------------------------------------------------------------ */
  step(
    "2. A close whose timeout runs out: the job is aborted, then run() resolves",
  );

  const timed = await running("timed", async (signal, order) => {
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    order.push("job aborted");
    return "never sent";
  });
  const started = performance.now();
  const timedClose = timed.worker.close({ timeout: 300 });
  check("run() is still waiting inside the timeout", await pending(timed.run));
  await timed.run;
  await timedClose;
  const took = performance.now() - started;
  show("run() resolved after", `${Math.round(took)} ms`);
  checkEqual("the abort came first, then run() resolved", timed.order, [
    "job aborted",
    "run() resolved",
  ]);
  check("not before the timeout", took >= 250);
  await timed.queue.close();

  /* ------------------------------------------------------------------ */
  step("3. close({ force: true }): the job is aborted at once");

  const forced = await running("forced", async (signal, order) => {
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    order.push("job aborted");
    return "never sent";
  });
  const forcedStarted = performance.now();
  await forced.worker.close({ force: true });
  await forced.run;
  checkEqual("the abort came first, then run() resolved", forced.order, [
    "job aborted",
    "run() resolved",
  ]);
  check(
    "well inside the default lock duration",
    performance.now() - forcedStarted < 5_000,
  );
  await forced.queue.close();

  /* ------------------------------------------------------------------ */
  step("4. A second run() joining the first waits the same way");

  const second = gate();
  const joined = await running("joined", async (_signal, order) => {
    await second.opened;
    order.push("job finished");
    return "sent";
  });
  const again = joined.worker.run().then(() => {
    joined.order.push("second run() resolved");
  });
  const joinedClose = joined.worker.close();
  check("the second run() is waiting too", await pending(again));
  second.open();
  await Promise.all([joined.run, again, joinedClose]);
  checkEqual("both resolved after the job", joined.order[0], "job finished");
  checkEqual("both resolved", joined.order.length, 3);

  /* ------------------------------------------------------------------ */
  step("5. run() on a closed worker resolves at once");

  let closedRun = false;
  void joined.worker.run().then(() => {
    closedRun = true;
  });
  await waitFor("run() on the closed worker", () => closedRun, {
    timeout: 1_000,
  });
  check("it resolved", closedRun);
  await joined.queue.close();
} finally {
  await driver.close().catch(() => {});
}

summary();
