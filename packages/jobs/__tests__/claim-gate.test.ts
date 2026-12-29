/**
 * The claim gate: a target that says how many attempts it can take now. A
 * worker over it claims no more than that, nothing at `0`, sleeps rather than
 * spins while it is reached, and claims at once when the gate wakes it.
 */

import type { WorkerTargetAttempt } from "../lib/index";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunQueue, BunQueueWorker, MemoryDriver } from "../lib/index";
import { CLAIM_GATE } from "../lib/queue/claimGate";
import { testNamespace, waitFor } from "./helpers";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** A target of `free` slots, each attempt holding one until `release()`. */
function gatedTarget(free: number) {
  const state = {
    free,
    /** capacity() calls: a hot loop shows here. */
    reads: 0,
    /** Attempts started. */
    started: 0,
    wakes: new Set<() => void>(),
    held: [] as (() => void)[],
  };
  const gate = {
    capacity: () => {
      state.reads += 1;
      return state.free;
    },
    watch: (wake: () => void) => {
      state.wakes.add(wake);
      return () => state.wakes.delete(wake);
    },
  };
  const wakeAll = () => {
    for (const wake of state.wakes) {
      wake();
    }
  };
  const target = () => ({
    name: "gated",
    run: async (_attempt: WorkerTargetAttempt) => {
      state.started += 1;
      state.free -= 1;
      await new Promise<void>((resolve) => state.held.push(resolve));
      state.free += 1;
      wakeAll();
      return "done";
    },
    [CLAIM_GATE]: gate,
  });
  return {
    state,
    target,
    /** Opens `slots` more, as an executor connecting does. */
    open: (slots: number) => {
      state.free += slots;
      wakeAll();
    },
    /** Lets every held attempt finish. */
    release: () => {
      for (const resolve of state.held.splice(0)) {
        resolve();
      }
    },
  };
}

/** A queue and a worker of `concurrency` over `target`, running. */
function workerOver(target: unknown, concurrency: number) {
  const driver = new MemoryDriver();
  const namespace = testNamespace("gate");
  const queue = new BunQueue("media", {
    namespace,
    driver,
    logger: noopLogger,
  });
  const worker = new BunQueueWorker("media", async () => "done", {
    namespace,
    driver,
    logger: noopLogger,
    concurrency,
    pollInterval: 5,
    waitToExit: false,
    target: target as never,
  });
  closers.push(async () => {
    await worker.close({ force: true });
    await queue.close();
  });
  void worker.run();
  return { queue, worker };
}

/** The states of `ids`, in order. */
async function states(queue: BunQueue, ids: string[]): Promise<string[]> {
  return Promise.all(
    ids.map(async (id) => (await queue.getJob(id))?.state ?? "missing"),
  );
}

describe("the claim gate", () => {
  it("claims nothing at capacity 0, and does not spin while jobs wait", async () => {
    const gated = gatedTarget(0);
    const { queue } = workerOver(gated.target, 4);
    const jobs = await Promise.all(
      [1, 2, 3].map((n) => queue.add("resize", { n })),
    );
    await Bun.sleep(400);
    expect(gated.state.started).toBe(0);
    expect(
      await states(
        queue,
        jobs.map((job) => job.id),
      ),
    ).toEqual(["waiting", "waiting", "waiting"]);
    // A pass per wake or per slot, not one per poll interval: at a 5 ms
    // poll, a spinning loop reads it some 80 times in 400 ms.
    expect(gated.state.reads).toBeLessThan(10);
  });

  it("claims at once when the gate opens, no more than it says, and the rest as slots free", async () => {
    const gated = gatedTarget(0);
    const { queue } = workerOver(gated.target, 4);
    const jobs = await Promise.all(
      [1, 2, 3].map((n) => queue.add("resize", { n })),
    );
    await Bun.sleep(100);
    const opened = performance.now();
    gated.open(2);
    await waitFor(() => gated.state.started === 2, { timeout: 2_000 });
    // Woken by the gate, not by a lock-duration sleep running out.
    expect(performance.now() - opened).toBeLessThan(500);
    await Bun.sleep(150);
    expect(gated.state.started).toBe(2);
    expect(
      (
        await states(
          queue,
          jobs.map((job) => job.id),
        )
      ).sort(),
    ).toEqual(["active", "active", "waiting"]);
    gated.release();
    await waitFor(() => gated.state.started === 3, { timeout: 2_000 });
    gated.release();
    await waitFor(
      async () =>
        (
          await states(
            queue,
            jobs.map((job) => job.id),
          )
        ).every((state) => state === "completed"),
      { timeout: 2_000 },
    );
  });

  it("never claims past the worker's own concurrency, whatever the gate says", async () => {
    const gated = gatedTarget(100);
    const { queue } = workerOver(gated.target, 2);
    await Promise.all([1, 2, 3, 4].map((n) => queue.add("resize", { n })));
    await waitFor(() => gated.state.started === 2, { timeout: 2_000 });
    await Bun.sleep(150);
    expect(gated.state.started).toBe(2);
    gated.release();
  });

  it("negative control: the same target without the gate claims at once", async () => {
    const gated = gatedTarget(0);
    const ungated = () => {
      const { [CLAIM_GATE]: _gate, ...rest } = gated.target();
      return rest;
    };
    const { queue } = workerOver(ungated, 4);
    await Promise.all([1, 2, 3].map((n) => queue.add("resize", { n })));
    await waitFor(() => gated.state.started === 3, { timeout: 2_000 });
    gated.release();
  });
});
