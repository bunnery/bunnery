/**
 * A remote executor frozen with SIGSTOP mid-attempt: its process keeps its
 * port, and the kernel still accepts connections to it, but it answers
 * nothing. Over `http-stream`, the worker must notice from the silence alone
 * and know the attempt lost within `attemptSilenceMs` plus one keepalive
 * interval: the stream's liveness cuts it, and the re-attach and the status
 * question, sent together, each wait one interval. The job then fails as a
 * lost attempt, and runs again on another executor when there is one; it
 * never waits for its lock, and `jobs.close()` never hangs on it.
 */
import type { SpawnedExecutor } from "../helpers/spawnExecutor";
import { createTestLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { testNamespace, waitFor } from "../helpers";
import { interceptingHttpProxy } from "../helpers/faultProxies";
import { SECRET } from "../helpers/remoteExecutor";
import { spawnExecutor } from "../helpers/spawnExecutor";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

const KEEPALIVE = 1_000;
const SILENCE = 2_000;
/** The bound: the silence, then one interval for the questions it raises. */
const BOUND = SILENCE + KEEPALIVE;
/**
 * Timer and scheduling slack on a loaded machine. Less than one interval, so
 * a fix that asks its questions one after the other (two intervals) fails.
 */
const SLACK = 700;

/** A spawned executor, killed after the test. */
async function executor(name: string): Promise<SpawnedExecutor> {
  const spawned = await spawnExecutor({ name, heartbeatMs: KEEPALIVE });
  cleanups.push(() => spawned.kill());
  return spawned;
}

/** A context and a running `http-stream` remote worker of `media` at `url`. */
function worker(url: string) {
  const { logger, events } = createTestLogger();
  const jobs = new BunJobs({
    namespace: testNamespace("frozen"),
    driver: new MemoryDriver(),
    logger,
  });
  let closed = false;
  cleanups.push(() => (closed ? undefined : jobs.close()));
  const remote = jobs.remoteWorker(
    "media",
    {
      url,
      secret: SECRET,
      binding: "http-stream",
      heartbeat: {
        keepaliveMs: KEEPALIVE,
        livenessTimeoutMs: SILENCE,
        attemptSilenceMs: SILENCE,
      },
      transportRetry: { attempts: 2, maxDelay: 50 },
      health: { canary: false, readinessIntervalMs: 0 },
    },
    { pollInterval: 10, maxBlock: 20, lockDuration: 30_000 },
  );
  void remote.run();
  const close = async () => {
    closed = true;
    await jobs.close();
  };
  return { jobs, events, close };
}

/** What the log said, for a failure message. */
function logOf(events: readonly { level: string; message: string }[]): string {
  return JSON.stringify(events.map((e) => `${e.level} ${e.message}`));
}

describe("an executor frozen mid-attempt, over http-stream", () => {
  it("with no other executor: the attempt is lost within the bound, and counts", async () => {
    const only = await executor("only");
    const { jobs, events, close } = worker(only.url);
    const queue = jobs.queue("media");
    const job = await queue.add("slow", { ms: 60_000 }, { attempts: 1 });
    await waitFor(() => only.ran.some((entry) => entry.job === job.id), {
      timeout: 10_000,
      message: "the job never started on the executor",
    });
    // Its accepted frame and a heartbeat or two arrive first.
    await Bun.sleep(300);
    const frozenAt = Date.now();
    await only.freeze();
    await waitFor(async () => (await queue.getJob(job.id))?.state === "dead", {
      timeout: BOUND + 5_000,
      message: async () =>
        `still ${JSON.stringify(await queue.getJob(job.id))} ${logOf(events)}`,
    });
    const record = (await queue.getJob(job.id))!;
    expect(record.failedReason?.name).toBe("RemoteAttemptLostError");
    expect(record.failedReason?.message).toContain("did not answer");
    expect(record.attemptsMade).toBe(1);
    expect(record.finishedOn! - frozenAt).toBeLessThan(BOUND + SLACK);
    // Nothing is left waiting on the frozen process.
    const closing = Date.now();
    await close();
    expect(Date.now() - closing).toBeLessThan(KEEPALIVE);
  }, 30_000);

  it("behind a balancer with a second executor: lost within the bound, then done there", async () => {
    const first = await executor("first");
    const second = await executor("second");
    let current = new URL(first.url).origin;
    const proxy = interceptingHttpProxy(() => current);
    cleanups.push(() => proxy.stop());
    const { jobs, events } = worker(`${proxy.origin}/jobs`);
    const queue = jobs.queue("media");
    const job = await queue.add(
      "slow",
      { ms: 1_500 },
      { attempts: 2, backoff: 0 },
    );
    await waitFor(() => first.ran.some((entry) => entry.job === job.id), {
      timeout: 10_000,
      message: "the job never started on the first executor",
    });
    // Once its accepted frame is in: an attempt the worker never heard
    // confirmed is sent again within the same attempt, and does not count.
    await Bun.sleep(300);
    const frozenAt = Date.now();
    await first.freeze();
    // The balancer stops sending to it, as a health check would.
    current = new URL(second.url).origin;
    await waitFor(
      async () => (await queue.getJob(job.id))?.state === "completed",
      {
        timeout: BOUND + 10_000,
        message: async () =>
          `still ${JSON.stringify(await queue.getJob(job.id))} ${logOf(events)}`,
      },
    );
    const record = (await queue.getJob(job.id))!;
    expect(record.returnValue).toEqual({ by: "second" });
    expect(record.attemptsMade).toBe(2);
    expect(record.stacktrace[0]?.name).toBe("RemoteAttemptLostError");
    const rerun = second.ran.find((entry) => entry.job === job.id);
    expect(rerun?.attempt).toBe(2);
    // The second attempt started within the bound of the freeze.
    expect(rerun!.at - frozenAt).toBeLessThan(BOUND + SLACK);
  }, 40_000);

  it("closed while the attempt waits on the frozen executor: close() ends within the bound", async () => {
    const only = await executor("only");
    const { jobs, close } = worker(only.url);
    const queue = jobs.queue("media");
    const job = await queue.add("slow", { ms: 60_000 }, { attempts: 3 });
    await waitFor(() => only.ran.some((entry) => entry.job === job.id), {
      timeout: 10_000,
    });
    await Bun.sleep(300);
    const frozenAt = Date.now();
    await only.freeze();
    await close();
    expect(Date.now() - frozenAt).toBeLessThan(BOUND + SLACK);
  }, 30_000);
});

describe("an executor killed mid-attempt, over http-stream", () => {
  it("is noticed at once: the connection resets, and nothing answers", async () => {
    const only = await executor("only");
    const { jobs, events } = worker(only.url);
    const queue = jobs.queue("media");
    const job = await queue.add("slow", { ms: 60_000 }, { attempts: 1 });
    await waitFor(() => only.ran.some((entry) => entry.job === job.id), {
      timeout: 10_000,
    });
    await Bun.sleep(300);
    const killedAt = Date.now();
    await only.kill();
    await waitFor(async () => (await queue.getJob(job.id))?.state === "dead", {
      timeout: BOUND + 5_000,
      message: async () =>
        `still ${JSON.stringify(await queue.getJob(job.id))} ${logOf(events)}`,
    });
    const record = (await queue.getJob(job.id))!;
    expect(record.failedReason?.name).toBe("RemoteAttemptLostError");
    // No silence to wait for: well inside the liveness timeout.
    expect(record.finishedOn! - killedAt).toBeLessThan(SILENCE);
  }, 30_000);
});
