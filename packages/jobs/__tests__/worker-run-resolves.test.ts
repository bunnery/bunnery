import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunQueue, BunQueueWorker, MemoryDriver } from "../lib/index";
import { testNamespace, waitFor } from "./helpers";

/**
 * `run()` resolves once the loop has stopped and the close that stopped it
 * has finished: after every job in flight has settled on a graceful close,
 * and once a forced close, or a graceful one out of time, has abandoned them.
 *
 * It used to resolve the moment `close()` set its closing flag, before a
 * single job in flight had settled (bunnery/bunnery#1420), so the documented
 * supervisor pattern, `await worker.run()` and then exit, ran on while the
 * jobs were still running and their completions unwritten.
 */

const closers: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) {
    await close().catch(() => undefined);
  }
});

interface Setup {
  queue: BunQueue<{ n: number }>;
  worker: BunQueueWorker<{ n: number }>;
  /** The order things happened in, for the assertions. */
  order: string[];
  /** How many jobs the processor finished. */
  settled: { count: number };
}

/** A queue holding `jobs` jobs and a worker for it, not yet running. */
async function setup(
  processor: (
    signal: AbortSignal,
    settled: { count: number },
    order: string[],
  ) => Promise<void>,
  { jobs = 4, concurrency = 2 } = {},
): Promise<Setup> {
  const driver = new MemoryDriver();
  const namespace = testNamespace("run-resolves");
  const options = { namespace, driver, logger: noopLogger };
  const queue = new BunQueue<{ n: number }>("run-resolves", options);
  for (let n = 1; n <= jobs; n++) {
    await queue.add("job", { n });
  }

  const order: string[] = [];
  const settled = { count: 0 };
  const worker = new BunQueueWorker<{ n: number }>(
    "run-resolves",
    async (_job, context) => await processor(context.signal, settled, order),
    { ...options, concurrency },
  );
  closers.push(
    async () => await worker.close({ force: true }),
    async () => await queue.close(),
  );
  return { queue, worker, order, settled };
}

/** Resolves once `count` jobs have become active on `worker`. */
function activeCount(
  worker: BunQueueWorker<{ n: number }>,
  count: number,
): Promise<void> {
  let started = 0;
  return new Promise((resolve) => {
    worker.on("active", () => {
      if (++started === count) {
        resolve();
      }
    });
  });
}

describe("BunQueueWorker.run() resolves once the worker is closed", () => {
  it("waits for the jobs in flight on a graceful close", async () => {
    const { queue, worker, order, settled } = await setup(
      async (_signal, done) => {
        await Bun.sleep(150);
        done.count++;
      },
    );

    const busy = activeCount(worker, 2);
    const running = worker.run().then(() => {
      order.push(`run:${settled.count}`);
    });
    await busy;

    const closing = worker.close({ timeout: 8_000 }).then(() => {
      order.push(`close:${settled.count}`);
    });
    await Promise.all([running, closing]);

    // Both jobs in flight settled before run() resolved, and so did the close.
    expect(order).toEqual(["close:2", "run:2"]);
    const counts = await queue.count();
    expect(counts.completed).toBe(2);
    expect(counts.active).toBe(0);
  });

  it("holds every run() call, not only the first", async () => {
    const { worker, order, settled } = await setup(async (_signal, done) => {
      await Bun.sleep(150);
      done.count++;
    });

    const busy = activeCount(worker, 2);
    const first = worker.run().then(() => {
      order.push(`first:${settled.count}`);
    });
    await busy;
    // A run() on a worker already running joins the one under way.
    const second = worker.run().then(() => {
      order.push(`second:${settled.count}`);
    });

    await worker.close({ timeout: 8_000 });
    order.push(`close:${settled.count}`);
    await Promise.all([first, second]);

    expect(order[0]).toBe("close:2");
    expect(order.slice(1).sort()).toEqual(["first:2", "second:2"]);
  });

  it("resolves after a close whose timeout ran out, not when it began", async () => {
    // Ignores its signal, so the close's timeout is what ends the wait.
    const { worker, order } = await setup(async () => {
      await Bun.sleep(1_500);
    });

    const busy = activeCount(worker, 2);
    const running = worker.run().then(() => order.push("run"));
    await busy;

    const began = performance.now();
    const closing = worker.close({ timeout: 200 }).then(() => {
      order.push("close");
    });
    await running;
    const waited = performance.now() - began;
    await closing;

    expect(order).toEqual(["close", "run"]);
    // At least the timeout, less a little for timer slack.
    expect(waited).toBeGreaterThanOrEqual(180);
  });

  it("resolves after a forced close has aborted the jobs in flight", async () => {
    const { worker, order } = await setup(async (signal, _done, seen) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      seen.push("aborted");
    });

    const busy = activeCount(worker, 2);
    const running = worker.run().then(() => order.push("run"));
    await busy;

    const closing = worker.close({ force: true }).then(() => {
      order.push("close");
    });
    await Promise.all([running, closing]);

    // The jobs were aborted, and run() waited for the close that aborted them.
    expect(order.filter((step) => step === "aborted")).toHaveLength(2);
    expect(order.indexOf("close")).toBeLessThan(order.indexOf("run"));
  });

  it("resolves after a close that ended the startup", async () => {
    const { worker, order } = await setup(async () => {});

    const running = worker.run().then(() => order.push("run"));
    // Still connecting: the close ends the startup there.
    const closing = worker.close().then(() => order.push("close"));
    await Promise.all([running, closing]);

    expect(order).toEqual(["close", "run"]);
  });

  it("still resolves at once on a worker already closed", async () => {
    const { worker } = await setup(async () => {});
    const running = worker.run();
    await waitFor(() => worker.isRunning);
    await worker.close();
    await running;

    const started = performance.now();
    await worker.run();
    expect(performance.now() - started).toBeLessThan(100);
  });
});
