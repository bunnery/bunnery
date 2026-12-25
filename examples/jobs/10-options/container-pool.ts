/**
 * Option tour: a `container` target's pool — `reuse`, `spares` and
 * `recycleAfter` — on a real Docker engine, each behaviour asserted, and the
 * pool's counts on the worker's record.
 *
 * ```bash
 * docker pull oven/bun:1             # once
 * bun 10-options/container-pool.ts
 * ```
 *
 * The refusals run anywhere. The rest needs a reachable Docker and the
 * `oven/bun:1` image (`EXAMPLE_CONTAINER_IMAGE` names another); without
 * them the tour says it skipped, and why. This checkout is mounted read-only
 * into each container, so the image needs nothing of its own: an
 * application's image would have `@bunnery/jobs` and its processor
 * installed instead.
 *
 * Worth knowing:
 *
 * - `reuse: "never"`, the default, gives every attempt a container no other
 *   attempt used. `spares` of them (the smaller of the concurrency and 2
 *   unless set) start once `worker.run()` has passed its checks, so an
 *   attempt need not wait for the engine; each is used once.
 * - A spare starts before its job exists, so the run id is not in its
 *   environment from the start: the runner inside sets `BUN_JOBS_RUN_ID`
 *   when the attempt begins.
 * - `spares: 0` starts each attempt's container when the attempt needs it.
 * - `reuse: "worker"` runs attempt after attempt in one container, each on a
 *   fresh thread, so globals never carry over — but `/tmp` and anything a
 *   job leaves running do, so it is for code you trust. `recycleAfter`
 *   replaces a container after that many attempts.
 * - `worker.target.container.pool` counts the containers as they are now:
 *   `idle` (waiting), `starting`, `busy` (running an attempt) and `started`
 *   so far. The worker's heartbeat record carries the same counts.
 */
import type { ContainerTarget, JobsDriver } from "@bunnery/jobs";
import type {
  ContainerReport,
  ContainerReportData,
} from "./processors/container-pool-report";
import { join, resolve } from "node:path";
import process from "node:process";
import { BunQueue, BunQueueWorker, createDriver } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

/** The image every container runs. */
const IMAGE = process.env.EXAMPLE_CONTAINER_IMAGE ?? "oven/bun:1";
/** This checkout, mounted into each container so it finds `@bunnery/jobs`. */
const ROOT = resolve(import.meta.dir, "../../..");
/** The processor, at the same path inside the container as here. */
const PROCESSOR = join(
  import.meta.dir,
  "processors",
  "container-pool-report.ts",
);

/** Runs the Docker CLI and answers its exit code and output. */
function docker(args: string[]): { code: number; out: string } {
  const result = Bun.spawnSync(["docker", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode ?? -1,
    out: `${result.stdout.toString()}${result.stderr.toString()}`.trim(),
  };
}

/** Why the Docker steps cannot run here, or `undefined` when they can. */
const unavailable = (() => {
  if (!Bun.which("docker")) {
    return "no docker CLI on PATH";
  }
  const version = docker(["version", "--format={{.Server.Version}}"]);
  if (version.code !== 0) {
    return `no reachable Docker engine (${version.out.split("\n")[0]})`;
  }
  if (docker(["image", "inspect", "--format={{.Id}}", IMAGE]).code !== 0) {
    return `the image ${IMAGE} is not present (docker pull ${IMAGE})`;
  }
  return undefined;
})();

if (unavailable) {
  // The runner reads a first line starting "skipped:" as a skip.
  console.log(
    `skipped: ${unavailable}; only the refusals (step 1) ran, every Docker step was skipped`,
  );
}

title("A container target's pool");

/**
 * Snap Docker (Ubuntu's `snap install docker`) needs its own AppArmor
 * profile, or every container fails before it starts.
 */
const SNAP = (Bun.which("docker") ?? "").startsWith("/snap/");

/** The target every step starts from: this checkout mounted read-only. */
function target(extra: Partial<ContainerTarget> = {}): ContainerTarget {
  return {
    kind: "container",
    image: IMAGE,
    pull: "never",
    mounts: [{ source: ROOT, target: ROOT }],
    ...(SNAP ? { security: { apparmor: "snap.docker.dockerd" } } : {}),
    ...extra,
  };
}

const driver: JobsDriver = createDriver(exampleDriver());
const namespace = exampleNamespace("container-pool");
const queue = new BunQueue<ContainerReportData, ContainerReport>("boxed", {
  namespace,
  driver,
});
/** Workers to close however the tour ends. */
const workers: BunQueueWorker[] = [];

/** A worker on `extra`'s target, not yet running. */
function workerOn(
  extra: Partial<ContainerTarget>,
  concurrency = 1,
): BunQueueWorker<ContainerReportData, ContainerReport> {
  const worker = new BunQueueWorker<ContainerReportData, ContainerReport>(
    "boxed",
    PROCESSOR,
    {
      namespace,
      driver,
      concurrency,
      pollInterval: 25,
      target: target(extra),
    },
  );
  workers.push(worker as BunQueueWorker);
  return worker;
}

/** Runs one job after another, each after the last finished, and answers their reports. */
async function runInTurn(
  secrets: string[],
): Promise<{ id: string; report: ContainerReport }[]> {
  const done: { id: string; report: ContainerReport }[] = [];
  for (const secret of secrets) {
    const job = await queue.add("report", { secret }, { attempts: 1 });
    await waitFor(
      `job ${job.id} to finish`,
      async () => (await queue.getJob(job.id))?.finishedOn != null,
      { timeout: 60_000 },
    );
    const stored = await queue.getJob(job.id);
    checkEqual(`job ${job.id} completed`, stored?.state, "completed");
    done.push({ id: job.id, report: stored!.returnValue as ContainerReport });
  }
  return done;
}

try {
  /* ---------------------------------------------------------------- */
  step("1. Each option belongs to one reuse mode; the other refuses it");

  const refused = (extra: Record<string, unknown>) => () =>
    new BunQueueWorker("boxed", PROCESSOR, {
      namespace,
      driver,
      target: { kind: "container", image: IMAGE, ...extra } as ContainerTarget,
    });
  await checkRejects(
    'spares with reuse: "worker"',
    refused({ reuse: "worker", spares: 1 }),
    { code: "CONFIG", message: /spares applies to reuse: "never"/ },
  );
  await checkRejects(
    'recycleAfter with reuse: "never"',
    refused({ recycleAfter: 10 }),
    { code: "CONFIG", message: /recycleAfter applies to reuse: "worker"/ },
  );
  await checkRejects("spares above 64", refused({ spares: 65 }), {
    code: "CONFIG",
    message: /spares must be a whole number from 0 to 64/,
  });
  await checkRejects("negative spares", refused({ spares: -1 }), {
    code: "CONFIG",
    message: /spares must be a whole number/,
  });
  await checkRejects(
    "recycleAfter of 0",
    refused({ reuse: "worker", recycleAfter: 0 }),
    {
      code: "CONFIG",
      message: /recycleAfter must be a whole number of at least 1/,
    },
  );
  await checkRejects(
    "a reuse mode it does not know",
    refused({ reuse: "always" }),
    {
      code: "CONFIG",
      message: /reuse must be "never" or "worker"/,
    },
  );

  // Before run(), the pool has started nothing; its counts say so.
  const idle = workerOn({}, 4);
  checkEqual(
    "the pool before run(): nothing started",
    idle.target.container?.pool,
    {
      reuse: "never",
      spares: 2,
      idle: 0,
      starting: 0,
      busy: 0,
      started: 0,
    },
  );

  if (!unavailable) {
    /* -------------------------------------------------------------- */
    step('2. reuse: "never" — spares started ahead, each used once');

    const single = workerOn({ spares: 2 });
    void single.run();
    await waitFor(
      "two spares to be waiting",
      () => single.target.container?.pool?.idle === 2,
      {
        timeout: 60_000,
      },
    );
    show(
      "the pool once run() has passed its checks",
      single.target.container?.pool,
    );
    const reports = await runInTurn(["tenant-a", "tenant-b", "tenant-c"]);
    checkEqual(
      "a container per attempt (three host names)",
      new Set(reports.map(({ report }) => report.host)).size,
      3,
    );
    checkEqual(
      "nothing of one job reached the next",
      reports.map(({ report }) => report.leftInGlobals),
      [null, null, null],
    );
    check(
      "BUN_JOBS_RUN_ID is each attempt's own, set when it started",
      reports.every(({ id, report }) => report.runId === `${id}.1`),
      reports.map(({ report }) => report.runId),
    );
    await waitFor(
      "the spares to be refilled",
      () => single.target.container?.pool?.idle === 2,
      {
        timeout: 60_000,
      },
    );
    // Two spares at the start, and one more for each of the three taken.
    checkEqual(
      "containers started so far",
      single.target.container?.pool?.started,
      5,
    );
    const [record] = (await queue.listWorkers()).filter(
      (worker) => worker.id === single.id,
    );
    check(
      "the heartbeat record carries the pool's counts",
      record?.target?.container?.pool?.reuse === "never",
      record?.target?.container,
    );
    await single.close();
    checkEqual(
      "close() retires the waiting spares",
      single.target.container?.pool?.idle,
      0,
    );

    /* -------------------------------------------------------------- */
    step("3. spares: 0 — each attempt's container starts when it needs one");

    const onDemand = workerOn({ spares: 0 });
    void onDemand.run();
    const [first] = await runInTurn(["on-demand"]);
    check("it ran", first !== undefined);
    await waitFor(
      "the attempt's container to be gone",
      () => onDemand.target.container?.pool?.busy === 0,
      {
        timeout: 30_000,
      },
    );
    checkEqual(
      "one container started, none waiting",
      onDemand.target.container?.pool,
      {
        reuse: "never",
        spares: 0,
        idle: 0,
        starting: 0,
        busy: 0,
        started: 1,
      },
    );
    await onDemand.close();

    /* -------------------------------------------------------------- */
    step('4. reuse: "worker" with recycleAfter: 2 — trusted code only');

    const warm = workerOn({ reuse: "worker", recycleAfter: 2 });
    void warm.run();
    const runs = await runInTurn(["first", "second", "third"]);
    const hosts = runs.map(({ report }) => report.host);
    checkEqual("the first two attempts shared a container", hosts[0], hosts[1]);
    check(
      "the third ran in a fresh one (recycleAfter: 2)",
      hosts[2] !== hosts[0],
      hosts,
    );
    checkEqual(
      "each attempt ran on a fresh thread: no global carried over",
      runs.map(({ report }) => report.leftInGlobals),
      [null, null, null],
    );
    checkEqual(
      "two containers started",
      warm.target.container?.pool?.started,
      2,
    );
    checkEqual(
      "no spares in this mode",
      warm.target.container?.pool?.spares,
      undefined,
    );
    await warm.close();
  }
} finally {
  for (const worker of workers) {
    await worker.close({ force: true }).catch(() => undefined);
  }
  await queue.close();
  await driver.purge(namespace);
  await driver.close();
}

summary();
