/**
 * A runner whose runs happen on a remote executor: the runner keeps the
 * schedule, the history, the overlap rules and stop and kill; the executor
 * runs each run.
 *
 * ```bash
 * bun 07-runner/remote-runner.ts
 * EXAMPLE_DRIVER=sqlite bun 07-runner/remote-runner.ts
 * ```
 *
 * `jobs.remoteRunner(id, { url, secret }, options)` is a runner like any
 * other, scheduled or triggered, whose runs go to `createRemoteExecutor()`
 * as one signed request each. The executor finds the handler it registered
 * under the runner's id in `runs`, runs it with the run's context (its id,
 * source, arguments, deadline and an abort signal), and answers with the
 * result, its log lines and its progress, which the runner records. Its runs
 * record `mode: "remote"`.
 *
 * It checks:
 *
 * - a run on the executor: its result, log line and progress, `mode: "remote"`
 *   in the history, and what `info()` says of the executor;
 * - an executor that has no handler for the runner fails the run at once with
 *   `HandlerNotFoundError`;
 * - an executor that says it is not ready fails the run at once with
 *   `RemoteEndpointError`, and so does one nothing answers at;
 * - a timeout asks the executor to stop the run: the handler's `signal`
 *   aborts, and the run is recorded `timeout`;
 * - `kill()` asks the same, and the run is recorded `killed`;
 * - `send()` over plain HTTP returns `false`: messages need a session.
 *
 * Both ends run in this process here, the executor on `Bun.serve`.
 */
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote runner");

// Both ends hold the same key, at least 32 bytes. A real one comes from the
// environment of each side: `openssl rand -base64 48` makes one.
const secret = "example-secret-not-a-real-one-0123456789";

/** While true, the executor says it is not ready for new work. */
let databaseDown = false;
/** The slow runs whose handler has started on the executor. */
const begun: string[] = [];
/** The slow runs whose handler the runner asked to stop. */
const stopped: string[] = [];

// --- the executor: anywhere that serves HTTP -------------------------------

const executor = createRemoteExecutor({
  secret,
  name: "reports-executor",
  runs: {
    "nightly-report": async (run) => {
      const { day } = run.args as { day: string };
      await run.log(`building the report for ${day}`);
      await run.progress(50);
      return { day, rows: 3, source: run.source };
    },
    "slow-export": async (run) =>
      await new Promise((_resolve, reject) => {
        begun.push(run.runId);
        run.signal.addEventListener("abort", () => {
          stopped.push(run.runId);
          reject(new Error("stopped by the runner"));
        });
      }),
  },
  health: {
    check: () => [
      databaseDown
        ? { id: "database", status: "fail", detail: "no connection" }
        : { id: "database", status: "pass" },
    ],
  },
});
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: executor,
});
const url = `http://127.0.0.1:${server.port}/jobs`; // http: to loopback only

// --- the runners: beside the store -----------------------------------------

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-runner"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});
const nightly = jobs.remoteRunner(
  "nightly-report",
  { url, secret },
  { name: "Nightly report", timeout: 20_000 },
);
const weekly = jobs.remoteRunner("weekly-report", { url, secret });
const slow = jobs.remoteRunner(
  "slow-export",
  { url, secret },
  { timeout: 500, closeTimeout: 2_000 },
);
for (const runner of [nightly, weekly, slow]) {
  await runner.start();
}

/** Starts a run now and returns its id. */
async function trigger(runner: typeof nightly, args?: unknown) {
  const outcome = await runner.trigger(
    args === undefined ? undefined : { args },
  );
  if (outcome.outcome !== "started") {
    throw new Error(`the run did not start: ${JSON.stringify(outcome)}`);
  }
  return outcome.runId;
}

/** A run's history entry once it has finished. */
async function finished(runner: typeof nightly, runId: string) {
  const entry = async () =>
    (await runner.history(10)).find((run) => run.runId === runId);
  await waitFor(`run ${runId} finished`, async () => {
    const run = await entry();
    return run !== undefined && run.status !== "running";
  });
  return (await entry())!;
}

try {
  step(
    "1. A run happens on the executor; its result, log and progress come back",
  );
  const progress: unknown[] = [];
  nightly.on("progress", (_run, value) => progress.push(value));
  const run = await finished(
    nightly,
    await trigger(nightly, { day: "2026-12-25" }),
  );
  show("run", { status: run.status, mode: run.mode, result: run.result });
  checkEqual(
    "it succeeded on the executor, recorded mode remote",
    [run.status, run.mode],
    ["success", "remote"],
  );
  checkEqual("the handler's result is the run's", run.result, {
    day: "2026-12-25",
    rows: 3,
    source: "manual",
  });
  checkEqual("its progress arrived", progress, [50]);
  const info = await nightly.info();
  show("info", {
    executionMode: info.executionMode,
    endpoint: info.endpoint,
    remote: info.remote,
  });
  check(
    "info() names the executor and the runners it runs",
    info.executionMode === "remote" &&
      info.remote?.name === "reports-executor" &&
      info.remote.names?.includes("nightly-report") === true,
    info.remote,
  );

  step("2. An executor without a handler for the runner fails the run at once");
  const missing = await finished(weekly, await trigger(weekly));
  checkEqual(
    "failed with HandlerNotFoundError",
    [missing.status, missing.error?.name],
    ["failed", "HandlerNotFoundError"],
  );

  step("3. An executor that is not ready fails the run at once");
  databaseDown = true;
  const refused = await finished(nightly, await trigger(nightly, { day: "x" }));
  databaseDown = false;
  show("error", refused.error?.message);
  checkEqual(
    "failed with RemoteEndpointError",
    [refused.status, refused.error?.name],
    ["failed", "RemoteEndpointError"],
  );

  step("4. A timeout asks the executor to stop the run");
  const timedOut = await finished(slow, await trigger(slow));
  await waitFor("the handler's signal aborted", () =>
    stopped.includes(timedOut.runId),
  );
  checkEqual(
    "recorded timeout, and not given up as detached",
    [timedOut.status, timedOut.detached],
    ["timeout", undefined],
  );

  step("5. kill() asks the executor to stop it too");
  const killId = await trigger(slow);
  // Once the executor runs it: a run killed before it was sent has nothing
  // there to stop.
  await waitFor("the handler started on the executor", () =>
    begun.includes(killId),
  );
  await slow.kill(killId, { reason: "operator" });
  const killed = await finished(slow, killId);
  await waitFor("the killed run's signal aborted", () =>
    stopped.includes(killId),
  );
  checkEqual("recorded killed", killed.status, "killed");

  step("6. Messages need a session: over plain HTTP send() returns false");
  checkEqual(
    "send() with no run active here is false",
    nightly.send({ hello: "run" }),
    false,
  );

  step("7. An executor nothing answers at fails the run at once");
  await server.stop(true);
  const gone = jobs.remoteRunner("gone-report", { url, secret });
  await gone.start();
  const unreachable = await finished(gone, await trigger(gone));
  checkEqual(
    "failed with RemoteEndpointError",
    [unreachable.status, unreachable.error?.name],
    ["failed", "RemoteEndpointError"],
  );
} finally {
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
