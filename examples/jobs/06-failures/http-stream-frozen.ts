/**
 * A remote executor frozen mid-job, over the `http-stream` binding: its
 * heartbeats stop, and the worker knows the attempt lost within seconds.
 *
 * ```bash
 * bun 06-failures/http-stream-frozen.ts
 * EXAMPLE_DRIVER=sqlite bun 06-failures/http-stream-frozen.ts
 * ```
 *
 * A process stopped with `SIGSTOP` (a paused container, a VM frozen for a
 * snapshot, a debugger) keeps its port, and the kernel still accepts
 * connections to it, but it answers nothing. Over `http-stream` the executor
 * writes a heartbeat into the answer every `heartbeatMs` while a job runs,
 * so silence means something:
 *
 * - a stream silent for `heartbeat.livenessTimeoutMs` counts as cut;
 * - the worker then asks for the rest of the stream and for the attempt's
 *   status together, and waits at most one `heartbeat.keepaliveMs` for
 *   either;
 * - with no answer, the attempt fails with `RemoteAttemptLostError`, which
 *   counts as an attempt and retries per the job's `attempts`, on whichever
 *   executor answers next.
 *
 * So a frozen executor is found `livenessTimeoutMs` plus one keepalive after
 * its last frame (about 35 s with the defaults; 3 s here), not at the job's
 * `timeout`. A pause shorter than the liveness timeout loses nothing: the
 * stream picks up where it stopped. Over `http`, by contrast, only the job's
 * `timeout` ends the attempt: `http-frozen.ts`.
 *
 * The executors run in processes of their own
 * (`helpers/remote-executor-process.ts`), so they can be frozen.
 */
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { spawnExecutor } from "./helpers/spawn-executor";

title("A frozen remote executor, over http-stream");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** The executors' heartbeat interval, and the worker's keepalive to match. */
const KEEPALIVE = 1_000;
/** How long a silent stream lasts before it counts as cut. */
const LIVENESS = 2_000;
/** When a frozen executor's attempt is known lost: the silence, then one interval. */
const BOUND = LIVENESS + KEEPALIVE;
/** Timer and scheduling slack. */
const SLACK = 1_000;
/** The job's own time limit: far longer than the bound, so it is not what ends the attempt. */
const TIMEOUT = 60_000;

const first = await spawnExecutor({
  name: "render-1",
  secret,
  heartbeatMs: KEEPALIVE,
});
const second = await spawnExecutor({
  name: "render-2",
  secret,
  heartbeatMs: KEEPALIVE,
});
const third = await spawnExecutor({
  name: "render-3",
  secret,
  heartbeatMs: KEEPALIVE,
});

// A small load balancer in front of `second` and `third`: it sends each
// request to whichever is current, as one does after its health check.
let current = new URL(second.url).origin;
const balancer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    const url = new URL(request.url);
    const bodyless = request.method === "GET" || request.method === "HEAD";
    try {
      return await fetch(`${current}${url.pathname}${url.search}`, {
        method: request.method,
        headers: request.headers,
        body: bodyless ? undefined : await request.arrayBuffer(),
        signal: request.signal,
        // A stream is passed through as it arrives.
        decompress: false,
      });
    } catch (error) {
      return new Response(`balancer: ${String(error)}`, { status: 502 });
    }
  },
});

const jobs = new BunJobs({
  namespace: exampleNamespace("http-stream-frozen"),
  driver: exampleDriver(),
});

/** The options every remote worker here shares. */
const remote: Omit<RemoteEndpointTarget, "kind" | "url"> = {
  secret,
  binding: "http-stream",
  heartbeat: {
    keepaliveMs: KEEPALIVE,
    livenessTimeoutMs: LIVENESS,
    attemptSilenceMs: LIVENESS,
  },
};
const direct = jobs.remoteWorker(
  "render",
  { url: first.url, ...remote },
  { pollInterval: 10 },
);
const balanced = jobs.remoteWorker(
  "balanced",
  { url: `http://127.0.0.1:${balancer.port}/jobs`, ...remote },
  { pollInterval: 10 },
);
void direct.run();
void balanced.run();

/** A job's stored record. */
async function record(queue: string, id: string) {
  return (await jobs.queue(queue).getJob(id))!;
}

/** Waits until job `id` has started on `executor`. */
async function startedOn(
  executor: { ran: readonly { ran: string }[] },
  id: string,
) {
  await waitFor(`job ${id} to start`, () =>
    executor.ran.some((entry) => entry.ran === id),
  );
  // Its `accepted` frame and a heartbeat arrive first.
  await Bun.sleep(300);
}

try {
  step(
    "1. The control: a pause shorter than the liveness timeout loses nothing",
  );
  const paused = await jobs
    .queue("render")
    .add("render", { ms: 1_500 }, { timeout: TIMEOUT, attempts: 1 });
  await startedOn(first, paused.id);
  first.freeze();
  await Bun.sleep(LIVENESS / 4);
  first.thaw();
  show("frozen for", `${LIVENESS / 4} ms, then thawed`);
  await waitFor("the paused job to complete", async () => {
    return (await record("render", paused.id)).state === "completed";
  });
  const resumed = await record("render", paused.id);
  checkEqual(
    "it completed on the same executor, in its first attempt",
    [resumed.returnValue, resumed.attemptsMade],
    [{ by: "render-1" }, 1],
  );
  checkEqual(
    "and ran there once",
    first.ran.filter((entry) => entry.ran === paused.id).length,
    1,
  );

  step("2. Frozen for good: the attempt is known lost within the bound");
  const lost = await jobs
    .queue("render")
    .add("render", { ms: TIMEOUT }, { timeout: TIMEOUT, attempts: 1 });
  await startedOn(first, lost.id);
  const frozenAt = Date.now();
  first.freeze();
  show("executor frozen with SIGSTOP", { job: lost.id });
  await waitFor("the attempt to be given up", async () => {
    return (await record("render", lost.id)).state === "dead";
  });
  const dead = await record("render", lost.id);
  const after = dead.finishedOn! - frozenAt;
  show("the attempt ended", {
    after: `${after} ms`,
    error: `${dead.failedReason?.name}: ${dead.failedReason?.message}`,
  });
  checkEqual(
    "it failed as a lost attempt, and counted",
    [dead.failedReason?.name, dead.attemptsMade],
    ["RemoteAttemptLostError", 1],
  );
  check(
    `within the liveness timeout plus one keepalive (${BOUND} ms), not at the job's timeout`,
    after < BOUND + SLACK,
    { after, BOUND, SLACK },
  );

  step(
    "3. Behind a balancer: lost on the frozen executor, then done on another",
  );
  const moved = await jobs
    .queue("balanced")
    .add("render", { ms: 500 }, { timeout: TIMEOUT, attempts: 2, backoff: 0 });
  await startedOn(second, moved.id);
  second.freeze();
  // The balancer's health check takes the frozen one out.
  current = new URL(third.url).origin;
  show("render-2 frozen; the balancer now sends to", "render-3");
  await waitFor("the job to complete", async () => {
    return (await record("balanced", moved.id)).state === "completed";
  });
  const done = await record("balanced", moved.id);
  checkEqual(
    "it completed on the other executor, in its second attempt",
    [done.returnValue, done.attemptsMade],
    [{ by: "render-3" }, 2],
  );
  checkEqual(
    "the first attempt is recorded as lost",
    done.stacktrace[0]?.name,
    "RemoteAttemptLostError",
  );
} finally {
  await direct.close({ force: true });
  await balanced.close({ force: true });
  await jobs.purge();
  await jobs.close();
  await balancer.stop(true);
  await Promise.all([first.kill(), second.kill(), third.kill()]);
}

summary();
process.exit(process.exitCode ?? 0);
