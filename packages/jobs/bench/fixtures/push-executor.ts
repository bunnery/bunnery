/* eslint-disable antfu/no-top-level-await -- a process entry point */
import type { RemoteExecutor } from "../../lib/remote/index";
import type { ExecutorRuns } from "../lib/push-markers";
import process from "node:process";
import { createRemoteExecutor } from "../../lib/remote/index";
import * as serve from "../../lib/remote/serve/index";
import { READY_MARKER, RUNS_MARKER } from "../lib/push-markers";

/**
 * The executor the push benchmarks send their jobs to: `createRemoteExecutor()`
 * with one trivial handler, served on a loopback port the system picks, in a
 * process of its own.
 *
 * Its own process, so the worker and the executor each have a core, as they
 * would in a deployment; what is measured is the protocol between them (the
 * signing, the JSON, the HTTP or session framing), not one event loop doing
 * both halves.
 *
 * It counts every run of the `bench` handler by sequence number, and prints
 * the count when it is told to stop (`SIGTERM`), so the benchmark can check
 * that every job ran exactly once on this side too, not only that every job
 * was recorded completed on the worker's.
 *
 * Driven by environment variables, set by `lib/push-scenarios.ts`:
 * - `BENCH_EXECUTOR_SERVE`: `http` (also `http-stream` and `sse`), `ws` or `tcp`;
 * - `BENCH_EXECUTOR_SECRET`: the shared secret;
 * - `BENCH_EXECUTOR_JOBS`: how many sequence numbers to expect;
 * - `BENCH_EXECUTOR_BATCH`: the executor's `maxBatch`;
 * - `BENCH_EXECUTOR_CAPACITY`: its `maxConcurrency`.
 */

/** A server the executor is reachable through. */
interface Served {
  /** What a worker's `url` names. */
  readonly url: URL;
  /** Stops listening. */
  stop: (force?: boolean) => Promise<void>;
}

/** A serve function, as the trees that have one export it. */
type ServeFunction = (
  executor: RemoteExecutor,
  options: { port: number; hostname: string; path?: string },
) => Served;

/**
 * The serve function for `kind`, or `undefined` when this tree has none.
 *
 * Read from the module by name, so this file type-checks on a tree without
 * the WebSocket or TCP binding, and the benchmark reports those as not
 * available instead of failing to load.
 */
function serveFunction(kind: string): ServeFunction | undefined {
  const exported = serve as unknown as Record<string, unknown>;
  const name =
    kind === "ws"
      ? "serveWebSocket"
      : kind === "tcp"
        ? "serveTcp"
        : "serveHttp";
  const found = exported[name];
  return typeof found === "function" ? (found as ServeFunction) : undefined;
}

/** Reads a positive integer from the environment. */
function positive(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const kind = process.env.BENCH_EXECUTOR_SERVE ?? "http";
const secret = process.env.BENCH_EXECUTOR_SECRET ?? "";
const expected = positive("BENCH_EXECUTOR_JOBS", 1);

const seen = new Uint16Array(expected);
const runs: ExecutorRuns = { distinct: 0, duplicates: 0, strays: 0 };

const executor = createRemoteExecutor({
  secret,
  name: "bench-executor",
  maxBatch: positive("BENCH_EXECUTOR_BATCH", 1),
  maxConcurrency: positive("BENCH_EXECUTOR_CAPACITY", 64),
  handlers: {
    // The least a handler can do: note the run and hand the sequence number
    // back, so the worker can check the result belongs to the job.
    bench: (job) => {
      const seq = (job.data as { seq: number }).seq;
      if (!Number.isInteger(seq) || seq < 0 || seq >= expected) runs.strays++;
      else if (seen[seq] > 0) runs.duplicates++;
      else {
        seen[seq] = 1;
        runs.distinct++;
      }
      return { seq };
    },
  },
});

const serveWith = serveFunction(kind);
if (serveWith === undefined) {
  process.stderr.write(`this tree has no ${kind} executor server\n`);
  process.exit(2);
}

const served = serveWith(executor, {
  port: 0,
  hostname: "127.0.0.1",
  ...(kind === "tcp" ? {} : { path: "/jobs" }),
});

process.on("SIGTERM", () => {
  process.stdout.write(`${RUNS_MARKER}${JSON.stringify(runs)}\n`);
  void served.stop(true).finally(() => process.exit(0));
});

process.stdout.write(`${READY_MARKER}${served.url.href}\n`);
