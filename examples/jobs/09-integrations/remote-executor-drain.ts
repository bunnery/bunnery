/**
 * The executor's side of health: `readiness()`, `/readyz`, and `drain()`
 * for a clean shutdown.
 *
 * ```bash
 * bun 09-integrations/remote-executor-drain.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-executor-drain.ts
 * ```
 *
 * `executor.readiness()` says whether the executor takes new work now:
 * `{ ready, reason?, capacity }`, where the reason is `"busy"` (every slot of
 * `maxConcurrency` taken), `"checks-failed"` (an author's `health.check`
 * failing) or `"draining"`. `GET …/readyz` answers the same, `200` or `503`
 * with the reason, for a platform's readiness probe; `serveHttp()` also
 * answers it at the server's root.
 *
 * `executor.drain({ graceMs? })` is the shutdown: from the call on, a new
 * attempt is answered `DRAINING` (a worker keeps the job in its claim and
 * asks again later, counting no failure, so a replacement executor behind
 * the same address takes it), `/readyz` answers `503 draining`, and once what runs
 * has finished (at most `graceMs`, 30 s by default) every session is closed.
 * Call it from the platform's stop signal (`SIGTERM`), then stop the server.
 *
 * It also shows what `createRemoteExecutor()` refuses for `heartbeatMs`
 * (how often a streamed answer or a session says what runs, 5 s by default,
 * from 1 s to 60 s) and what `drain()` refuses.
 */
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote executor's readiness, and drain()");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** While true, the author's check fails (step 3). */
let diskFull = false;
/** Opened by the example to let the slow job finish. */
let release: () => void = () => {};

const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  maxConcurrency: 1,
  heartbeatMs: 1_000,
  health: {
    check: async () => [
      diskFull
        ? { id: "disk", status: "fail", detail: "full" }
        : { id: "disk", status: "pass" },
    ],
  },
  handlers: {
    resize: async (job) => {
      if ((job.data as { slow?: boolean }).slow === true) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return "resized";
    },
  },
});
const server = serveHttp(executor, {
  port: 0,
  hostname: "127.0.0.1",
  path: "/jobs",
});
const base = `http://127.0.0.1:${server.port}`;

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-executor-drain"),
  driver: createDriver(exampleDriver()),
});
const queue = jobs.queue("media");
const worker = jobs.remoteWorker(
  "media",
  {
    url: `${base}/jobs`,
    secret,
    health: { canaryIntervalMs: 0, readinessIntervalMs: 200 },
  },
  { pollInterval: 10, maxBlock: 20 },
);
void worker.run();

/** `/readyz`'s status and body. */
async function readyz(): Promise<[number, unknown]> {
  const response = await fetch(`${base}/readyz`);
  return [response.status, await response.json()];
}

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(
    `job ${id} ${state}`,
    async () => (await queue.getJob(id))?.state === state,
  );
  return (await queue.getJob(id))!;
}

try {
  step("1. Ready: a free slot, and every check passing");
  const first = await queue.add("resize", {});
  await settled(first.id, "completed");
  show("readiness()", await executor.readiness());
  checkEqual("readiness() says ready", await executor.readiness(), {
    ready: true,
    capacity: { inFlight: 0, max: 1 },
  });
  checkEqual("/readyz answers 200", await readyz(), [200, { ready: true }]);

  step("2. Busy: its one slot taken");
  const slow = await queue.add("resize", { slow: true });
  await waitFor("the slow job to start", async () => {
    return (await executor.readiness()).reason === "busy";
  });
  checkEqual(
    "readiness() and /readyz say busy",
    [(await executor.readiness()).reason, await readyz()],
    ["busy", [503, { ready: false, reason: "busy" }]],
  );
  release();
  await settled(slow.id, "completed");

  step("3. An author's check failing");
  diskFull = true;
  show("readiness()", await executor.readiness());
  checkEqual(
    "readiness() and /readyz say checks-failed",
    [(await executor.readiness()).reason, (await readyz())[0]],
    ["checks-failed", 503],
  );
  await waitFor("the worker to see it", () => {
    return worker.target.remote?.health?.reason === "no-capacity";
  });
  checkEqual(
    "the worker reads no-capacity, and sends nothing new",
    worker.target.remote?.health?.state,
    "degraded",
  );
  diskFull = false;

  step("4. drain(): what runs finishes, nothing new starts");
  const running = await queue.add("resize", { slow: true });
  await waitFor("the job to start", async () => {
    return (await executor.readiness()).reason === "busy";
  });
  const drained = executor.drain({ graceMs: 5_000 });
  checkEqual("/readyz answers 503 draining at once", await readyz(), [
    503,
    { ready: false, reason: "draining" },
  ]);
  const waiting = await queue.add("resize", {});
  release();
  const done = await settled(running.id, "completed");
  checkEqual(
    "the running job completed in the grace",
    done.returnValue,
    "resized",
  );
  await drained;
  show("readiness()", await executor.readiness());
  checkEqual(
    "readiness() says draining",
    (await executor.readiness()).reason,
    "draining",
  );
  await Bun.sleep(500);
  const left = (await queue.getJob(waiting.id))!;
  show("the job added after", {
    state: left.state,
    attemptsMade: left.attemptsMade,
  });
  check(
    "the job added after is not failed: it waits for another executor",
    left.state !== "failed" && left.state !== "completed",
    left.state,
  );
  checkEqual(
    "and the worker counted no failure",
    worker.target.remote?.failures,
    0,
  );

  step("5. What it refuses");
  await checkRejects(
    "drain() with a negative graceMs",
    () => executor.drain({ graceMs: -1 }),
    {
      name: "ConfigError",
      message: /^drain\(\): graceMs must be a whole number of ms from 0 to /,
    },
  );
  for (const heartbeatMs of [500, 61_000]) {
    let error: unknown;
    try {
      createRemoteExecutor({ secret, handlers: {}, heartbeatMs });
    } catch (caught) {
      error = caught;
    }
    show(`heartbeatMs ${heartbeatMs}`, (error as Error | undefined)?.message);
    check(
      `heartbeatMs ${heartbeatMs}: a ConfigError naming the bounds`,
      error instanceof ConfigError &&
        error.message ===
          "createRemoteExecutor(): heartbeatMs must be a whole number from 1000 to 60000",
      error,
    );
  }
} finally {
  release();
  await worker.close({ force: true });
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
