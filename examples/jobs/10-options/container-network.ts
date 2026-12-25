/**
 * Option tour: a `container` target's `network` — `"none"` (the default) or
 * `{ name }`, a network the operator made and fences — on a real Docker
 * engine, each behaviour asserted, with every refusal.
 *
 * ```bash
 * docker pull oven/bun:1             # once
 * bun 10-options/container-network.ts
 * ```
 *
 * The refusals run anywhere. The rest needs a reachable Docker and the
 * `oven/bun:1` image (`EXAMPLE_CONTAINER_IMAGE` names another); without
 * them the tour says it skipped, and why. It creates one internal network
 * of its own and removes it on the way out.
 *
 * Worth knowing:
 *
 * - With no `network`, or `"none"`, a container has no interface but
 *   loopback: no route to the internet, the host or another container.
 * - `{ name }` joins a network that already exists. The worker creates
 *   none and fences none: what the network reaches, every container on it
 *   reaches, and they reach each other. Make one with
 *   `docker network create --internal <name>` (no route out), or put an
 *   egress proxy on it. Docker's own `"bridge"` network reaches the
 *   host's published ports, so name one of yours.
 * - `worker.run()` checks the network exists before it claims a job, and
 *   fails with `IsolationUnavailableError`, step `"network"`, if it does not.
 * - The worker's record names the network (`target.container.network`),
 *   and leaves it out for none.
 */
import type { ContainerTarget, JobsDriver } from "@bunnery/jobs";
import type {
  ContainerReport,
  ContainerReportData,
} from "./processors/container-pool-report";
import { join, resolve } from "node:path";
import process from "node:process";
import {
  BunQueue,
  BunQueueWorker,
  createDriver,
  IsolationUnavailableError,
} from "@bunnery/jobs";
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
/** The internal network this tour creates, unique to the run. */
const NETWORK = `bunnery-example-${process.pid}`;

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

title("A container target's network");

/** Snap Docker needs its own AppArmor profile, or every container fails to start. */
const SNAP = (Bun.which("docker") ?? "").startsWith("/snap/");

/** The target every step starts from: this checkout mounted read-only. */
function target(extra: Partial<ContainerTarget> = {}): ContainerTarget {
  return {
    kind: "container",
    image: IMAGE,
    pull: "never",
    spares: 0,
    mounts: [{ source: ROOT, target: ROOT }],
    ...(SNAP ? { security: { apparmor: "snap.docker.dockerd" } } : {}),
    ...extra,
  };
}

const driver: JobsDriver = createDriver(exampleDriver());
const namespace = exampleNamespace("container-network");
const queue = new BunQueue<ContainerReportData, ContainerReport>("fenced", {
  namespace,
  driver,
});
/** Workers to close however the tour ends. */
const workers: BunQueueWorker[] = [];

/** A worker on `extra`'s target, not yet running. */
function workerOn(
  extra: Partial<ContainerTarget>,
): BunQueueWorker<ContainerReportData, ContainerReport> {
  const worker = new BunQueueWorker<ContainerReportData, ContainerReport>(
    "fenced",
    PROCESSOR,
    { namespace, driver, pollInterval: 25, target: target(extra) },
  );
  workers.push(worker as BunQueueWorker);
  return worker;
}

/** Runs one job on a running worker and answers its report. */
async function runOne(secret: string): Promise<ContainerReport | undefined> {
  const job = await queue.add("report", { secret }, { attempts: 1 });
  await waitFor(
    `job ${job.id} to finish`,
    async () => (await queue.getJob(job.id))?.finishedOn != null,
    { timeout: 60_000 },
  );
  const stored = await queue.getJob(job.id);
  checkEqual(`job ${job.id} completed`, stored?.state, "completed");
  return stored?.returnValue as ContainerReport | undefined;
}

try {
  /* ---------------------------------------------------------------- */
  step("1. Only no network or a plain name of one; the rest is refused");

  const refused = (network: unknown) => () =>
    new BunQueueWorker("fenced", PROCESSOR, {
      namespace,
      driver,
      target: { kind: "container", image: IMAGE, network } as ContainerTarget,
    });
  await checkRejects("the host's network", refused("host"), {
    code: "CONFIG",
    message: /the host's network is refused/,
  });
  await checkRejects("the host's network by name", refused({ name: "host" }), {
    code: "CONFIG",
    message: /the host's network is refused/,
  });
  await checkRejects(
    "another container's network",
    refused({ name: "container:db" }),
    { code: "CONFIG", message: /another container's or a namespace's network/ },
  );
  await checkRejects(
    "a name carrying a flag",
    refused({ name: "jobs --privileged" }),
    { code: "CONFIG", message: /network.name must be a network's name/ },
  );
  await checkRejects("a bare string", refused("jobs"), {
    code: "CONFIG",
    message: /network must be "none" or \{ name \}/,
  });
  await checkRejects(
    "a key it does not take",
    refused({ name: "jobs", driver: "bridge" }),
    { code: "CONFIG", message: /network does not take driver/ },
  );

  const named = workerOn({ network: { name: NETWORK } });
  checkEqual(
    "the record names the network",
    named.target.container?.network,
    NETWORK,
  );
  check(
    "and leaves it out for none",
    !("network" in (workerOn({}).target.container ?? {})),
  );

  if (!unavailable) {
    /* -------------------------------------------------------------- */
    step('2. "none", the default: loopback only');

    const none = workerOn({});
    void none.run();
    const isolated = await runOne("none");
    checkEqual("no interface but loopback", isolated?.interfaces, []);
    await none.close();

    /* -------------------------------------------------------------- */
    step("3. { name } of a network that does not exist: run() refuses");

    const missing = workerOn({ network: { name: `${NETWORK}-missing` } });
    const error = await checkRejects(
      "run() on a missing network",
      () => missing.run(),
      {
        name: "IsolationUnavailableError",
      },
    );
    if (error instanceof IsolationUnavailableError) {
      checkEqual("its step", error.context.step, "network");
      show("what it says", error.message);
    }

    /* -------------------------------------------------------------- */
    step("4. { name } of an internal network this tour created");

    const created = docker(["network", "create", "--internal", NETWORK]);
    checkEqual("docker network create --internal", created.code, 0);
    void named.run();
    const joined = await runOne("named");
    check(
      "the container has an interface on it",
      (joined?.interfaces.length ?? 0) > 0,
      joined?.interfaces,
    );
    const [record] = (await queue.listWorkers()).filter(
      (worker) => worker.id === named.id,
    );
    checkEqual(
      "the heartbeat record names it too",
      record?.target?.container?.network,
      NETWORK,
    );
    await named.close();
  }
} finally {
  for (const worker of workers) {
    await worker.close({ force: true }).catch(() => undefined);
  }
  if (!unavailable) {
    docker(["network", "rm", NETWORK]);
  }
  await queue.close();
  await driver.purge(namespace);
  await driver.close();
}

summary();
