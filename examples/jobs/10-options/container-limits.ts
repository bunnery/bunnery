/**
 * Option tour: a container target's `limits`, `maxLogBytes` and stopping. A
 * job that runs out of memory is killed alone, output past `maxLogBytes` is
 * cut with a line saying so, and a job past its time is asked to stop, then
 * killed after `closeTimeout`; a `docker stop` from outside is handled as a
 * close. The engine choices (`engine: { cli: "podman" }`, `runtime:
 * "runsc"`) run when they are installed, and skip saying what they need.
 *
 * ```bash
 * bun 10-options/container-limits.ts
 * EXAMPLE_CONTAINER_IMAGE=oven/bun:1.3 bun 10-options/container-limits.ts
 * ```
 *
 * Needs a Docker engine this user can reach and the image (`oven/bun:1`
 * unless `EXAMPLE_CONTAINER_IMAGE` names another) already pulled; without
 * either it skips, saying which. The checkout is mounted read-only, so the
 * image needs nothing installed.
 *
 * - **`limits: { memory, cpus, pids, tmpfs }`**: memory (swap set equal, so
 *   none), CPU, processes, and the `/tmp` size. A job that exhausts its
 *   memory is OOM-killed with its container (`ChildExitError`, exit code
 *   137); the worker and its next job carry on. `0` (no limit to the engine) and values below the floors are a
 *   `ConfigError` when the worker is built.
 * - **`maxLogBytes`**: the most of an attempt's own stdout and stderr kept as
 *   job log lines; past it one line says the rest was cut.
 * - **Stopping**: a timeout sends the runner a `close`; a processor that
 *   stops takes its container with it, one that ignores it keeps running
 *   until `closeTimeout`, when it is killed. The job fails at the timeout
 *   either way. A `docker stop` from outside is handled as a close too, and
 *   the attempt fails with `RunKilledError`.
 */
import type { ContainerTarget, JobsDriver } from "@bunnery/jobs";
import type { PressureData } from "./processors/container-pressure";
import { Buffer } from "node:buffer";
import { join, resolve } from "node:path";
import process from "node:process";
import {
  BunQueue,
  BunQueueWorker,
  ConfigError,
  createDriver,
} from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

/** The image every attempt runs in. */
const IMAGE = process.env.EXAMPLE_CONTAINER_IMAGE ?? "oven/bun:1";
/** The checkout, mounted read-only at its own path inside each container. */
const ROOT = resolve(import.meta.dir, "..", "..", "..");
/** Where `docker` is, or `null` when it is not on the `PATH`. */
const DOCKER = Bun.which("docker");

/** Runs `docker` and answers its exit code and output. */
function docker(args: string[]): { code: number; out: string } {
  const result = Bun.spawnSync([DOCKER ?? "docker", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode ?? -1,
    out: `${result.stdout.toString()}${result.stderr.toString()}`.trim(),
  };
}

/** Why this tour cannot run here, or `undefined` when it can. */
function skipReason(): string | undefined {
  if (!DOCKER) {
    return "no docker on the PATH: install Docker to run this example";
  }
  const version = docker(["version", "--format={{.Server.Version}}"]);
  if (version.code !== 0) {
    return `no Docker engine answers (${version.out.split("\n")[0] || `exit ${version.code}`})`;
  }
  if (docker(["image", "inspect", "--format={{.Id}}", IMAGE]).code !== 0) {
    return `the image ${IMAGE} is not present: docker pull ${IMAGE}`;
  }
  return undefined;
}

const reason = skipReason();
if (reason) {
  console.log(`skipped: ${reason}`);
  process.exit(0);
}

title("Container target: limits, output and stopping");

const driver: JobsDriver = createDriver(exampleDriver());
const namespace = exampleNamespace("container-limits");
const processorFile = join(
  import.meta.dir,
  "processors",
  "container-pressure.ts",
);
/** A container per attempt, plus the start-up probe's: allow for a slow engine. */
const LONG = { timeout: 150_000, interval: 50 };

/** The keys this tour's workers ran under, whose containers it may remove. */
const keys = new Set<string>();
process.once("exit", () => {
  for (const key of keys) {
    const ids = docker([
      "ps",
      "--all",
      "--quiet",
      `--filter=label=bun-jobs.worker-key=${key}`,
    ]).out;
    if (ids) docker(["rm", "--force", ...ids.split("\n")]);
  }
});

/** The target every step starts from, with this step's changes on top. */
function containerTarget(
  extra: Partial<ContainerTarget> = {},
): ContainerTarget {
  return {
    kind: "container",
    image: IMAGE,
    pull: "never",
    closeTimeout: 1_500,
    // Each attempt's container started on demand: this tour counts a
    // worker's containers, and a waiting spare would be one more
    // (container-pool.ts shows the spares).
    spares: 0,
    mounts: [{ source: ROOT, target: ROOT }],
    // Snap's Docker confines containers with its own AppArmor profile.
    ...((DOCKER ?? "").startsWith("/snap/")
      ? { security: { apparmor: "snap.docker.dockerd" } }
      : {}),
    ...extra,
  };
}

const queue = new BunQueue<PressureData, string>("pressure", {
  namespace,
  driver,
});

/** A worker on the queue with `extra` on its target, running. */
function start(extra: Partial<ContainerTarget>, label: string) {
  const key = `container-limits-${label}-${Date.now().toString(36)}`;
  keys.add(key);
  const worker = new BunQueueWorker<PressureData, string>(
    "pressure",
    processorFile,
    {
      namespace,
      driver,
      key,
      target: containerTarget(extra),
      pollInterval: 25,
    },
  );
  const running = worker.run();
  return {
    key,
    worker,
    close: async () => {
      await worker.close();
      await running;
    },
  };
}

/** A job's record once it has settled, completed or dead. */
async function settle(id: string) {
  await waitFor(
    `job ${id} to settle`,
    async () =>
      ["completed", "dead", "failed"].includes(
        (await queue.getJob(id))?.state ?? "",
      ),
    LONG,
  );
  return (await queue.getJob(id))!;
}

/* ------------------------------------------------------------------ */
step("1. limits: a job out of memory is killed alone");

const limited = start(
  { limits: { memory: "64m", cpus: 0.5, pids: 64, tmpfs: "16m" } },
  "memory",
);
const hog = await queue.add("hog", {}, { attempts: 1 });
const oom = await settle(hog.id);
show("its failure", {
  name: oom.failedReason?.name,
  message: oom.failedReason?.message,
  context: (oom.failedReason as { context?: unknown } | undefined)?.context,
});
checkEqual("the job failed, with no retry asked", oom.state, "dead");
checkEqual(
  "its container killed by the engine: ChildExitError, exit code 137",
  [oom.failedReason?.name, /code 137/.test(oom.failedReason?.message ?? "")],
  ["ChildExitError", true],
);
const after = await queue.add("chatty", { lines: 2 });
checkEqual(
  "the worker carries on: its next job completes",
  (await settle(after.id)).returnValue,
  "chatted",
);
await limited.close();

/* ------------------------------------------------------------------ */
step("2. maxLogBytes: the output past it is cut, and says so");

const quiet = start({ maxLogBytes: 1024 }, "logs");
const chatty = await queue.add("chatty", { lines: 200 });
await settle(chatty.id);
// Lines arriving together are written as one log entry, so read lines.
const lines = (await queue.getJobLogs(chatty.id)).logs.join("\n").split("\n");
show("the last two lines", lines.slice(-2));
const output = lines.slice(0, -1);
check(
  "at most 1024 bytes of output kept",
  Buffer.byteLength(output.join("\n")) <= 1024,
  { bytes: Buffer.byteLength(output.join("\n")) },
);
check(
  "and a last line saying the rest was cut",
  (lines.at(-1) ?? "").includes("cut at maxLogBytes (1024 bytes)"),
  lines.at(-1),
);
checkEqual(
  "the first line kept, the 200th dropped",
  [output[0], output.includes("line 200 of the processor's output")],
  ["line 1 of the processor's output", false],
);
await quiet.close();

/* ------------------------------------------------------------------ */
step("3. Stopping: asked to stop, then killed after closeTimeout");

/** This tour's containers under `key`, as the engine lists them. */
const containersOf = (workerKey: string) =>
  docker([
    "ps",
    "--all",
    "--quiet",
    `--filter=label=bun-jobs.worker-key=${workerKey}`,
  ]).out;

/**
 * Runs `name` past a 2 s timeout on a worker whose closeTimeout is 8 s: the
 * job's failure, and how long its container outlived it.
 */
async function timedOut(name: "polite" | "stubborn") {
  const worker = start({ closeTimeout: 8_000 }, name);
  const job = await queue.add(name, {}, { attempts: 1, timeout: 2_000 });
  const record = await settle(job.id);
  const deadAt = performance.now();
  const stillThereAfter3s = await (async () => {
    await Bun.sleep(3_000);
    return containersOf(worker.key) !== "";
  })();
  await waitFor(
    "its container to be gone",
    () => containersOf(worker.key) === "",
    LONG,
  );
  const outlived = Math.round(performance.now() - deadAt);
  await worker.close();
  return { record, stillThereAfter3s, outlived };
}

const polite = await timedOut("polite");
const stubborn = await timedOut("stubborn");
show("a processor that stops when asked", {
  failure: polite.record.failedReason?.name,
  containerOutlivedTheJobMs: polite.outlived,
});
show("one that ignores it", {
  failure: stubborn.record.failedReason?.name,
  containerOutlivedTheJobMs: stubborn.outlived,
});
checkEqual(
  "both fail as timed out, at the timeout",
  [polite.record.failedReason?.name, stubborn.record.failedReason?.name],
  ["JobTimeoutError", "JobTimeoutError"],
);
checkEqual(
  "the one that stopped took its container with it; the other's was still running",
  [polite.stillThereAfter3s, stubborn.stillThereAfter3s],
  [false, true],
);
check(
  "until closeTimeout, when it was killed",
  stubborn.outlived >= 6_000,
  stubborn.outlived,
);

/* ------------------------------------------------------------------ */
step("4. docker stop from outside: handled as a close");

const outside = start({}, "outside");
const job = await queue.add("polite", {}, { attempts: 1 });
await waitFor(
  "the processor running in its container",
  // Its processor has started: a stop while the runner is still starting
  // up ends the run with its exit code instead.
  async () =>
    (await queue.getJobLogs(job.id)).logs.includes("polite: started") &&
    containersOf(outside.key) !== "",
  LONG,
);
const [container] = containersOf(outside.key).split("\n");
docker(["stop", "--time=5", container]);
const closed = await settle(job.id);
show("its failure", {
  name: closed.failedReason?.name,
  message: closed.failedReason?.message,
});
checkEqual(
  "RunKilledError, without waiting out the job",
  closed.failedReason?.name,
  "RunKilledError",
);
await outside.close();

/* ------------------------------------------------------------------ */
step("5. Limits that would undo the isolation are refused at once");

/** Builds a worker on `target`, which is expected to throw. */
const build = (target: ContainerTarget) => () =>
  new BunQueueWorker("pressure", processorFile, { namespace, driver, target });
const CONFIG = { name: ConfigError.name };
await checkRejects(
  "memory 0, which the engine reads as no limit",
  build(containerTarget({ limits: { memory: "0" } })),
  CONFIG,
);
await checkRejects(
  "memory below 6m",
  build(containerTarget({ limits: { memory: "4m" } })),
  CONFIG,
);
await checkRejects(
  "pids below 16",
  build(containerTarget({ limits: { pids: 8 } })),
  CONFIG,
);

/* ------------------------------------------------------------------ */
step("6. Another engine or runtime, when installed");

const podman = Bun.which("podman");
if (podman === null) {
  console.log(
    '  skipped: engine: { cli: "podman" } needs the podman command on the PATH',
  );
} else {
  const onPodman = start({ engine: { cli: "podman" } }, "podman");
  const job = await queue.add("chatty", { lines: 1 });
  checkEqual("a job on Podman", (await settle(job.id)).returnValue, "chatted");
  await onPodman.close();
}
const runtimes = docker(["info", "--format={{json .Runtimes}}"]).out;
if (!runtimes.includes('"runsc"')) {
  console.log(
    '  skipped: runtime: "runsc" needs gVisor\'s runsc registered with the engine',
  );
} else {
  const gvisor = start({ runtime: "runsc" }, "runsc");
  const job = await queue.add("chatty", { lines: 1 });
  checkEqual(
    "a job under gVisor",
    (await settle(job.id)).returnValue,
    "chatted",
  );
  await gvisor.close();
}

await queue.close();
await driver.purge(namespace);
await driver.close();
summary();
