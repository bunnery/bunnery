/**
 * Option tour: `target: { kind: "container", image, … }` — each attempt in a
 * fresh, locked-down container, each behaviour asserted.
 *
 * ```bash
 * bun 10-options/container-target.ts
 * EXAMPLE_CONTAINER_IMAGE=oven/bun:1.3 bun 10-options/container-target.ts
 * ```
 *
 * Needs a Docker engine this user can reach and the image (`oven/bun:1`
 * unless `EXAMPLE_CONTAINER_IMAGE` names another) already pulled; without
 * either it skips, saying which. The image needs nothing installed: this
 * checkout is mounted read-only at its own path, so the processor file and
 * `@bunnery/jobs` inside the container are the ones beside this example. A
 * real deployment builds an image with its app and `@bunnery/jobs` in it, and
 * pins it by digest.
 *
 * Worth knowing:
 *
 * - The worker keeps the claim, the lock, the retries and the driver; the
 *   container gets only the processor call, over its stdin and stdout.
 *   `job.log`, `job.updateProgress` and `ctx.heartbeat` reach the worker that
 *   way, and the processor's own stdout and stderr become job log lines.
 * - The hardening is fixed, not optional: uid 65534, no capabilities, no
 *   network, a read-only root with a small writable `/tmp`, and an
 *   environment of the literal values in `env` only — nothing is copied from
 *   the worker's own (step 1).
 * - Some settings are refused outright with a `ConfigError` when the worker
 *   is built, before any engine is asked (step 2): a mount of the engine's
 *   socket, uid 0 without `allowRoot`, a key the target does not take.
 * - `worker.run()` checks the engine, the image and a probe container with
 *   the attempt's exact flags before it claims anything, and throws
 *   `IsolationUnavailableError` (with `context.step`) rather than run the job
 *   some other way (step 3).
 * - On snap Docker, whose AppArmor profile refuses `no-new-privileges`, the
 *   target needs `security: { apparmor: "snap.docker.dockerd" }`, which this
 *   tour sets when `docker` is the snap's.
 */
import type { ContainerTarget, JobsDriver } from "@bunnery/jobs";
import type {
  ContainerReport,
  ContainerReportData,
} from "./processors/container-report";
import { join, resolve } from "node:path";
import process from "node:process";
import {
  BunQueue,
  BunQueueWorker,
  ConfigError,
  createDriver,
  IsolationUnavailableError,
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

title("Container target");

const driver: JobsDriver = createDriver(exampleDriver());
const namespace = exampleNamespace("container-target");
const processorFile = join(
  import.meta.dir,
  "processors",
  "container-report.ts",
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
    if (ids) {
      docker(["rm", "--force", ...ids.split("\n")]);
    }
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
    closeTimeout: 2_000,
    // Read-only unless `readOnly: false` says otherwise.
    mounts: [{ source: ROOT, target: ROOT }],
    env: { TOUR_GREETING: "hello from env" },
    ...((DOCKER ?? "").startsWith("/snap/")
      ? { security: { apparmor: "snap.docker.dockerd" } }
      : {}),
    ...extra,
  };
}

/* ------------------------------------------------------------------ */
step("1. A job runs in a fresh, hardened container");

// In the worker's environment, and so nowhere in the container's.
process.env.TOUR_HOST_SECRET = "host-only-not-a-real-secret";

const queue = new BunQueue<ContainerReportData, ContainerReport>("boxed", {
  namespace,
  driver,
});
const key = `container-tour-${Date.now().toString(36)}`;
keys.add(key);
const worker = new BunQueueWorker<ContainerReportData, ContainerReport>(
  "boxed",
  processorFile,
  {
    namespace,
    driver,
    key,
    target: containerTarget(),
    pollInterval: 25,
  },
);
const running = worker.run();

const job = await queue.add(
  "report",
  { label: "first" },
  { removeOnComplete: false },
);
await waitFor(
  "the job to settle",
  async () =>
    ["completed", "dead"].includes((await queue.getJob(job.id))?.state ?? ""),
  LONG,
);
const stored = await queue.getJob(job.id);
show("returned", stored?.returnValue);

checkEqual("it completed", stored?.state, "completed");
const report = stored?.returnValue;
checkEqual(
  'as uid and gid 65534, with BUN_JOBS_MODE "container"',
  [report?.uid, report?.gid, report?.mode],
  [65534, 65534, "container"],
);
checkEqual("its data crossed into the container", report?.label, "first");
checkEqual(
  "env's literal value is there; the worker's own variable is not",
  [report?.greeting, report?.hostSecret],
  ["hello from env", null],
);
checkEqual(
  "the root filesystem is read-only, /tmp is writable",
  [report?.writeRoot, report?.writeTmp],
  ["EROFS", "ok"],
);
check(
  "no network: a public address cannot be reached",
  report?.network !== "reached",
  report?.network,
);
const { logs } = await queue.getJobLogs(job.id);
checkEqual(
  "its stdout and its job.log line are both job log lines",
  [...logs].sort(),
  ["a line through the channel", "stdout from the container: first"],
);

await worker.close();
await running;

/** This tour's containers under `key`, as the engine lists them. */
const containersOf = (workerKey: string) =>
  docker([
    "ps",
    "--all",
    "--quiet",
    `--filter=label=bun-jobs.worker-key=${workerKey}`,
  ]).out;
// A killed container counts as gone once its `docker run --rm` has exited;
// the engine may still be removing it when `close()` resolves.
await waitFor(
  "its containers to be removed",
  () => containersOf(key) === "",
  LONG,
).catch(() => undefined);
checkEqual(
  "no container is left behind once the worker has closed",
  containersOf(key),
  "",
);

/* ------------------------------------------------------------------ */
step("2. Settings that would undo the isolation are refused at once");

/** Builds a worker on `target`, which is expected to throw. */
const build = (target: ContainerTarget) => () =>
  new BunQueueWorker("boxed", processorFile, { namespace, driver, target });

const socket = await checkRejects(
  "a mount of the engine's socket",
  build(
    containerTarget({
      mounts: [
        { source: "/var/run/docker.sock", target: "/var/run/docker.sock" },
      ],
    }),
  ),
  { name: ConfigError.name },
);
show("its message", socket?.message);

const root = await checkRejects(
  "uid 0 without allowRoot",
  build(containerTarget({ user: "0:0" })),
  { name: ConfigError.name },
);
show("its message", root?.message);

// Plain JavaScript can pass anything; TypeScript would refuse this key.
const privileged = await checkRejects(
  "a key the target does not take (privileged)",
  build({ ...containerTarget(), privileged: true } as ContainerTarget),
  { name: ConfigError.name },
);
show("its message", privileged?.message);

/* ------------------------------------------------------------------ */
step("3. run() fails fast when it cannot isolate: no fallback");

const missing = new BunQueueWorker("boxed-missing", processorFile, {
  namespace,
  driver,
  key: `${key}-missing`,
  target: containerTarget({ image: "bunnery-tour/no-such-image:never" }),
});
keys.add(`${key}-missing`);
const failure = await checkRejects(
  "an image that is not there, under pull: never",
  async () => await missing.run(),
  { name: IsolationUnavailableError.name },
);
checkEqual(
  "its context names the step that failed",
  (failure as IsolationUnavailableError | undefined)?.context.step,
  "image",
);
await missing.close();

await queue.close();
await driver.purge(namespace);
await driver.close();
summary();
