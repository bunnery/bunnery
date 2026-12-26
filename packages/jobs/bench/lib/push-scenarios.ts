/* eslint-disable no-console -- a benchmark's output is its product */
import type { RemoteEndpointTarget } from "../../lib/index";
import type {
  LocalContender,
  PushContender,
  PushScenario,
  RemoteContender,
} from "../contenders/push/index";
import type { Measurement } from "./types";
import { join } from "node:path";
import process from "node:process";
import {
  BunQueue,
  BunQueueWorker,
  ConfigError,
  createDriver,
  RemoteWorker,
} from "../../lib/index";
import { endpointFor, SERVE_KIND } from "../contenders/push/index";
import { driverConfig } from "../contenders/queue/bun-jobs";
import { scratchDir } from "./env";
import { waitFor } from "./harness";
import type { ExecutorRuns } from "./push-markers";
import { READY_MARKER, RUNS_MARKER } from "./push-markers";
import { Arrivals } from "./queue-scenarios";
import { rate } from "./stats";

/**
 * What each push scenario does: jobs claimed by a remote worker on one
 * backend and run by a remote executor over one binding, the executor in a
 * process (or a runtime) of its own on this machine.
 *
 * Every scenario is a drain, timed as the queue benchmark's `throughput` is:
 * a pre-seeded backlog, from the worker starting to the last completion the
 * worker recorded. Every job is checked on both sides: the worker must
 * record each one completed exactly once with the result that belongs to it,
 * and (under Bun) the executor must have run each one exactly once. A run
 * that loses, repeats or mixes up a job is reported as failed, never as fast.
 */

/** The knobs a push scenario is run with. */
export interface PushConfig {
  /** Jobs per measured run. */
  jobs: number;
  /** The worker's concurrency: how many attempts it keeps in flight. */
  concurrency: number;
  /** Attempts per invoke (the target's `batch`), for `push-batch`. */
  batch: number;
  /** Seconds before a run gives up and reports what it was waiting for. */
  budgetSeconds: number;
  /** Queue name, unique per run. */
  name: string;
  /** Connection string for the backend. */
  url: string;
}

/** The shared secret of one run: a placeholder, made for this process only. */
const SECRET = `push-bench-placeholder-secret-${process.pid}-0123456789`;

/** The namespace the push benchmarks' queues live in. */
const NAMESPACE = "bench-push";

/** The job's data: its sequence number. */
interface PushJob {
  /** Monotonic sequence number, unique within a run. */
  seq: number;
}

/** What the local targets' processor answers. */
interface LocalResult {
  /** The job's sequence number. */
  seq: number;
  /** Where it ran: `BUN_JOBS_MODE`, or `"in-process"`. */
  mode: string;
}

/** A contender that cannot run here, with the reason shown in the table. */
class Skip extends Error {}

/** An executor this run sends its jobs to. */
interface RunningExecutor {
  /** What the worker's `url` names. */
  url: string;
  /** Stops it, and resolves to its run counts when it keeps them. */
  stop: () => Promise<ExecutorRuns | undefined>;
}

/**
 * The figure's name in the report and the baseline: scenario, then binding
 * and batch, or the local target.
 */
export function scenarioKey(
  scenario: PushScenario,
  contender: PushContender,
  batch: number,
): string {
  if (contender.host === "local") return `${scenario}:${contender.target}`;
  return scenario === "push-batch"
    ? `${scenario}:${contender.binding}:${batch}`
    : `${scenario}:${contender.binding}`;
}

/** The executor fixture's path. */
const FIXTURE = new URL("../fixtures/push-executor.ts", import.meta.url)
  .pathname;

/** Starts the executor fixture under Bun, in its own process. */
async function bunExecutor(
  contender: RemoteContender,
  config: PushConfig,
): Promise<RunningExecutor> {
  const proc = Bun.spawn([process.execPath, FIXTURE], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      BENCH_EXECUTOR_SERVE: SERVE_KIND[contender.binding],
      BENCH_EXECUTOR_SECRET: SECRET,
      BENCH_EXECUTOR_JOBS: String(config.jobs),
      BENCH_EXECUTOR_BATCH: String(config.batch),
      BENCH_EXECUTOR_CAPACITY: String(
        Math.max(64, config.concurrency * config.batch),
      ),
    },
  });

  // Read stdout as it arrives: the ready line comes first, the run counts
  // when the process is told to stop.
  let printed = "";
  const reading = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout) {
      printed += decoder.decode(chunk, { stream: true });
    }
  })();
  const stderr = new Response(proc.stderr).text();

  const line = (marker: string): string | undefined =>
    printed
      .split("\n")
      .find((candidate) => candidate.startsWith(marker))
      ?.slice(marker.length);

  let exitCode: number | undefined;
  void proc.exited.then((code) => {
    exitCode = code;
  });

  await waitFor(
    () => line(READY_MARKER) !== undefined || exitCode !== undefined,
    {
      timeoutMs: 15_000,
      message: "the executor never said where it listens",
    },
  );

  const url = line(READY_MARKER);
  if (url === undefined) {
    const reason = (await stderr).trim().split("\n").at(-1) ?? "";
    // Exit 2 is the fixture's "this tree has no server for that binding".
    if (exitCode === 2) throw new Skip(reason);
    throw new Error(`the executor exited ${exitCode}: ${reason}`);
  }

  let stopped: Promise<ExecutorRuns | undefined> | undefined;
  return {
    url,
    stop: () =>
      (stopped ??= (async () => {
        proc.kill("SIGTERM");
        const killer = setTimeout(() => proc.kill("SIGKILL"), 5_000);
        await proc.exited;
        clearTimeout(killer);
        await reading;
        const runs = line(RUNS_MARKER);
        return runs === undefined
          ? undefined
          : (JSON.parse(runs) as ExecutorRuns);
      })()),
  };
}

/** What this file needs of miniflare's `Miniflare`. */
interface MiniflareInstance {
  /** Resolves to the URL it listens on. */
  ready: Promise<URL>;
  /** Stops workerd. */
  dispose: () => Promise<void>;
}

/** The workerd smoke test's package, whose pinned miniflare this reuses. */
const WORKERD_PACKAGE = new URL("../../e2e/workerd/", import.meta.url).pathname;

/**
 * Starts the executor in workerd: the Cloudflare adapter bundled as one
 * module and run by miniflare on a loopback port.
 *
 * miniflare is taken from `packages/jobs/e2e/workerd`, where it is pinned for
 * the adapter's smoke test, so the bench package needs no dependency of its
 * own for it. Not installed there, the contender is skipped and says how to
 * install it.
 */
async function workerdExecutor(config: PushConfig): Promise<RunningExecutor> {
  const adapter = new URL(
    "../../lib/remote/adapters/cloudflare.ts",
    import.meta.url,
  ).pathname;
  if (!(await Bun.file(adapter).exists())) {
    throw new Skip("this tree has no Cloudflare adapter");
  }
  // Only the copy pinned there: one found further up the tree would be
  // whatever version another package happened to pull in.
  let entry: string | undefined;
  try {
    entry = Bun.resolveSync("miniflare", WORKERD_PACKAGE);
  } catch {
    entry = undefined;
  }
  if (entry === undefined || !entry.startsWith(WORKERD_PACKAGE)) {
    throw new Skip(
      "miniflare is not installed: cd packages/jobs/e2e/workerd && bun install --frozen-lockfile",
    );
  }
  const { Miniflare } = (await import(entry)) as {
    Miniflare: new (options: Record<string, unknown>) => MiniflareInstance;
  };

  const source = join(scratchDir(), `push-worker-${config.name}.ts`);
  await Bun.write(
    source,
    `import { createCloudflareHandler } from ${JSON.stringify(adapter)};
export default createCloudflareHandler({
  secret: (env) => env.BUN_JOBS_SECRET,
  name: "bench-executor-workerd",
  maxBatch: ${config.batch},
  maxConcurrency: ${Math.max(64, config.concurrency * config.batch)},
  handlers: { bench: (job) => ({ seq: job.data.seq }) },
});
`,
  );
  const built = await Bun.build({
    entrypoints: [source],
    target: "browser",
    format: "esm",
    throw: false,
  });
  if (!built.success) {
    throw new AggregateError(built.logs, "the workerd executor did not bundle");
  }
  const script = await built.outputs[0].text();

  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    telemetry: { enabled: false },
    // The built-in `cf` object, not one fetched from Cloudflare (and cached
    // in a `.wrangler/` folder in the working directory) on every start.
    cf: false,
    workers: [
      {
        config: {
          name: "executor",
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "worker.js",
            modules: { "worker.js": { type: "esm", contents: script } },
          },
          env: { BUN_JOBS_SECRET: { type: "text", value: SECRET } },
        },
      },
    ],
  });
  const ready = await mf.ready;
  let stopped: Promise<undefined> | undefined;
  return {
    url: new URL("/jobs", ready).href,
    stop: () => (stopped ??= mf.dispose().then(() => undefined)),
  };
}

/**
 * The executor for a gateway contender: one that dials in to a worker that
 * listens.
 *
 * The seam for `gateway-loopback`. Fill it once the executor side of the
 * gateway (an executor that connects out to a listening worker) is in the
 * tree; until then the contender is skipped with this reason.
 */
function gatewayExecutor(): Promise<RunningExecutor> {
  throw new Skip(
    "needs an executor that dials in to a listening worker, which this tree does not have yet",
  );
}

/** Runs one push scenario against one contender and returns what it measured. */
export async function runPushScenario(
  contender: PushContender,
  scenario: PushScenario,
  config: PushConfig,
): Promise<Measurement> {
  const identity = {
    contender: contender.id,
    scenario: scenarioKey(scenario, contender, config.batch),
    backend: contender.backend,
  };

  if (!contender.scenarios.includes(scenario)) {
    return {
      ...identity,
      count: 0,
      elapsedMs: 0,
      skipped: `not part of ${scenario}`,
    };
  }
  if (contender.host === "local") {
    return await runLocalScenario(contender, config, identity);
  }

  const errors: unknown[] = [];
  const completions = new Arrivals(config.jobs);
  let failures = 0;
  let mismatched = 0;
  let executor: RunningExecutor | undefined;
  let worker: RemoteWorker<PushJob, PushJob> | undefined;
  const driver = createDriver(driverConfig(contender.backend, config.url));
  const queue = new BunQueue<PushJob>(config.name, {
    namespace: NAMESPACE,
    driver,
    defaultJobOptions: { attempts: 1, removeOnComplete: true },
  });
  queue.on("error", (error) => errors.push(error));

  try {
    executor =
      contender.host === "workerd"
        ? await workerdExecutor(config)
        : contender.host === "gateway"
          ? await gatewayExecutor()
          : await bunExecutor(contender, config);

    const endpoint = endpointFor(contender.binding, executor.url);
    try {
      worker = new RemoteWorker<PushJob, PushJob>(
        config.name,
        {
          url: endpoint.url,
          // Read from a string: a tree without the binding refuses it here,
          // which is reported as a skip.
          binding: endpoint.binding as RemoteEndpointTarget["binding"],
          secret: SECRET,
          batch: config.batch,
          // No canary and no readiness checks: they would put jobs and
          // requests of their own into the measured drain.
          health: { canary: false, readinessIntervalMs: 0 },
        },
        {
          namespace: NAMESPACE,
          driver,
          concurrency: config.concurrency,
          autorun: false,
        },
      );
    } catch (error) {
      if (error instanceof ConfigError) throw new Skip(error.message);
      throw error;
    }

    worker.on("error", (error) => errors.push(error));
    // Emitted once the completion write has landed, as in the queue suite.
    worker.on("completed", (job, result) => {
      completions.record(job.data.seq);
      if (result?.seq !== job.data.seq) mismatched++;
    });
    worker.on("failed", (_job, error) => {
      failures++;
      errors.push(error);
    });

    for (let seq = 0; seq < config.jobs; seq += 500) {
      const count = Math.min(500, config.jobs - seq);
      await queue.addBulk(
        Array.from({ length: count }, (_unused, index) => ({
          name: "bench" as const,
          data: { seq: seq + index },
        })),
      );
    }

    const started = performance.now();
    void worker.run();
    await waitFor(
      () =>
        completions.distinct + completions.duplicates + failures >= config.jobs,
      { timeoutMs: config.budgetSeconds * 1000, message: "" },
    ).catch(() => {
      // Counted when the budget ran out, not when the wait began.
      throw new Error(
        `only ${completions.distinct}/${config.jobs} jobs were recorded completed (waited ${config.budgetSeconds * 1000}ms)`,
      );
    });
    const elapsedMs = completions.lastAt - started;

    await worker.close({ timeout: 5000 });
    worker = undefined;
    const runs = await executor.stop();

    const problem =
      (failures > 0 ? `${failures} jobs failed` : null) ??
      completions.problem(config.jobs, "completion") ??
      (mismatched > 0
        ? `${mismatched} jobs completed with another job's result`
        : null) ??
      runsProblem(contender, runs, config.jobs);

    if (problem !== null) {
      return {
        ...identity,
        count: completions.distinct,
        elapsedMs,
        failed: problem,
      };
    }

    return {
      ...identity,
      opsPerSec: rate(config.jobs, elapsedMs),
      count: config.jobs,
      elapsedMs,
    };
  } catch (error) {
    if (error instanceof Skip) {
      return { ...identity, count: 0, elapsedMs: 0, skipped: error.message };
    }
    return {
      ...identity,
      count: completions.distinct,
      elapsedMs: 0,
      failed: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await worker?.close({ force: true }).catch(() => {});
    await executor?.stop().catch(() => {});
    await queue.drain({ delayed: true }).catch(() => {});
    await queue.close().catch(() => {});
    await driver.close().catch(() => {});
    if (errors.length > 0) {
      const first = errors[0];
      console.error(
        `  ! ${contender.id}/${scenario}: ${errors.length} runtime error(s), first: ${
          first instanceof Error ? first.message : String(first)
        }`,
      );
    }
  }
}

/**
 * What the executor's own count says is wrong, or null. Under Bun it must
 * have run every job exactly once; in workerd it keeps no count.
 */
function runsProblem(
  contender: RemoteContender,
  runs: ExecutorRuns | undefined,
  expected: number,
): string | null {
  if (contender.host !== "bun") return null;
  if (runs === undefined) return "the executor reported no run count";
  if (runs.strays > 0) return `the executor ran ${runs.strays} unknown jobs`;
  if (runs.duplicates > 0) {
    return `the executor ran ${runs.duplicates} jobs more than once`;
  }
  if (runs.distinct !== expected) {
    return `the executor ran ${runs.distinct} of ${expected} jobs`;
  }
  return null;
}

/** The processor file every local target runs. */
const PROCESSOR = new URL("../fixtures/target-processor.ts", import.meta.url);

/**
 * The `target-local` drain: the same backlog run by a `BunQueueWorker` whose
 * attempts stay on this machine, in-process, in a fresh `Worker` or in a
 * fresh child process, so the push figures have their frame.
 *
 * Checked like the push drains: every job recorded completed exactly once,
 * with its own result, and each result saying it ran on the target asked
 * for (the processor reports `BUN_JOBS_MODE`).
 */
async function runLocalScenario(
  contender: LocalContender,
  config: PushConfig,
  identity: Pick<Measurement, "contender" | "scenario" | "backend">,
): Promise<Measurement> {
  const errors: unknown[] = [];
  const completions = new Arrivals(config.jobs);
  let failures = 0;
  let mismatched = 0;
  let elsewhere = 0;
  let worker: BunQueueWorker<PushJob, LocalResult> | undefined;
  const driver = createDriver(driverConfig(contender.backend, config.url));
  const queue = new BunQueue<PushJob>(config.name, {
    namespace: NAMESPACE,
    driver,
    defaultJobOptions: { attempts: 1, removeOnComplete: true },
  });
  queue.on("error", (error) => errors.push(error));

  try {
    worker = new BunQueueWorker<PushJob, LocalResult>(config.name, PROCESSOR, {
      namespace: NAMESPACE,
      driver,
      concurrency: config.concurrency,
      autorun: false,
      target: contender.target,
    });
    worker.on("error", (error) => errors.push(error));
    worker.on("completed", (job, result) => {
      completions.record(job.data.seq);
      if (result?.seq !== job.data.seq) mismatched++;
      if (result?.mode !== contender.target) elsewhere++;
    });
    worker.on("failed", (_job, error) => {
      failures++;
      errors.push(error);
    });

    for (let seq = 0; seq < config.jobs; seq += 500) {
      const count = Math.min(500, config.jobs - seq);
      await queue.addBulk(
        Array.from({ length: count }, (_unused, index) => ({
          name: "bench" as const,
          data: { seq: seq + index },
        })),
      );
    }

    const started = performance.now();
    void worker.run();
    await waitFor(
      () =>
        completions.distinct + completions.duplicates + failures >= config.jobs,
      { timeoutMs: config.budgetSeconds * 1000, message: "" },
    ).catch(() => {
      throw new Error(
        `only ${completions.distinct}/${config.jobs} jobs were recorded completed (waited ${config.budgetSeconds * 1000}ms)`,
      );
    });
    const elapsedMs = completions.lastAt - started;
    await worker.close({ timeout: 5000 });
    worker = undefined;

    const problem =
      (failures > 0 ? `${failures} jobs failed` : null) ??
      completions.problem(config.jobs, "completion") ??
      (mismatched > 0
        ? `${mismatched} jobs completed with another job's result`
        : null) ??
      (elsewhere > 0
        ? `${elsewhere} jobs ran somewhere other than ${contender.target}`
        : null);

    if (problem !== null) {
      return {
        ...identity,
        count: completions.distinct,
        elapsedMs,
        failed: problem,
      };
    }
    return {
      ...identity,
      opsPerSec: rate(config.jobs, elapsedMs),
      count: config.jobs,
      elapsedMs,
    };
  } catch (error) {
    return {
      ...identity,
      count: completions.distinct,
      elapsedMs: 0,
      failed: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await worker?.close({ force: true }).catch(() => {});
    await queue.drain({ delayed: true }).catch(() => {});
    await queue.close().catch(() => {});
    await driver.close().catch(() => {});
    if (errors.length > 0) {
      const first = errors[0];
      console.error(
        `  ! ${contender.id}/target-local: ${errors.length} runtime error(s), first: ${
          first instanceof Error ? first.message : String(first)
        }`,
      );
    }
  }
}
