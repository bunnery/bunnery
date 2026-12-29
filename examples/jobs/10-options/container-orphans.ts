/**
 * Option tour: the container target's orphan sweep. Every container is
 * labelled with its worker's key and id, its namespace and queue; a worker
 * starting up removes its key's containers on its queue whose worker is not
 * live and that are more than a minute old, so a crash leaks none past the
 * next start of a worker with that key.
 *
 * ```bash
 * bun 10-options/container-orphans.ts
 * ```
 *
 * Needs a Docker engine this user can reach and the image (`oven/bun:1`
 * unless `EXAMPLE_CONTAINER_IMAGE` names another) already pulled; without
 * either it skips, saying which. It waits a minute: the sweep leaves a
 * younger container alone, since a worker that has just started may own one
 * before its first report lands.
 *
 * - A container of a worker that is not live, more than a minute old: removed.
 * - One without a `bun-jobs.worker-id` label: left alone, since nothing says
 *   whose it is.
 * - One of another worker key, or another queue: left alone.
 */
import type { JobsDriver } from "@bunnery/jobs";
import { join, resolve } from "node:path";
import process from "node:process";
import { BunQueueWorker, createDriver } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

/** The image the containers run. */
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

title("Container target: the orphan sweep");

const driver: JobsDriver = createDriver(exampleDriver());
const namespace = exampleNamespace("container-orphans");
const key = `container-orphans-${Date.now().toString(36)}`;
const QUEUE = "boxed";

/** The containers this tour started, removed on exit whatever happens. */
const started: string[] = [];
process.once("exit", () => {
  if (started.length > 0) docker(["rm", "--force", ...started]);
});

/** Starts a sleeping container with these labels; answers its name. */
function leftBehind(label: string, labels: Record<string, string>): string {
  const name = `${key}-${label}`;
  const run = docker([
    "run",
    "--detach",
    `--name=${name}`,
    ...Object.entries(labels).map(([k, v]) => `--label=${k}=${v}`),
    IMAGE,
    "sleep",
    "600",
  ]);
  if (run.code !== 0) throw new Error(`docker run: ${run.out}`);
  started.push(name);
  return name;
}
/** Whether a container of that name still exists. */
const exists = (name: string) =>
  docker(["ps", "--all", "--quiet", `--filter=name=^${name}$`]).out !== "";

/* ------------------------------------------------------------------ */
step("1. Containers left behind, as by a worker that crashed");

const ours = {
  "bun-jobs.worker-key": key,
  "bun-jobs.namespace": namespace,
  "bun-jobs.queue": QUEUE,
};
const orphan = leftBehind("orphan", {
  ...ours,
  "bun-jobs.worker-id": `${key}.crashed`,
});
const unowned = leftBehind("unowned", ours);
const otherKey = leftBehind("other-key", {
  ...ours,
  "bun-jobs.worker-key": `${key}-other`,
  "bun-jobs.worker-id": `${key}-other.crashed`,
});
const otherQueue = leftBehind("other-queue", {
  ...ours,
  "bun-jobs.queue": "elsewhere",
  "bun-jobs.worker-id": `${key}.crashed`,
});
show("left behind", [orphan, unowned, otherKey, otherQueue]);

// The sweep takes only containers more than a minute old.
console.log("  waiting 61 s for them to be old enough to sweep");
await Bun.sleep(61_000);

/* ------------------------------------------------------------------ */
step("2. A worker with that key starts: its orphans are removed");

const worker = new BunQueueWorker(
  QUEUE,
  join(import.meta.dir, "processors", "container-pressure.ts"),
  {
    namespace,
    driver,
    key,
    target: {
      kind: "container",
      image: IMAGE,
      pull: "never",
      mounts: [{ source: ROOT, target: ROOT }],
      ...((DOCKER ?? "").startsWith("/snap/")
        ? { security: { apparmor: "snap.docker.dockerd" } }
        : {}),
    },
  },
);
const running = worker.run();
// run() resolves only when the worker stops; the sweep is part of its start.
await Bun.sleep(100);
const deadline = Date.now() + 60_000;
while (exists(orphan) && Date.now() < deadline) await Bun.sleep(200);
checkEqual(
  "the crashed worker's container, over a minute old: removed",
  exists(orphan),
  false,
);
checkEqual(
  "kept: one with no worker id, one of another key, one on another queue",
  [exists(unowned), exists(otherKey), exists(otherQueue)],
  [true, true, true],
);

await worker.close();
await running;
await driver.purge(namespace);
await driver.close();
summary();
