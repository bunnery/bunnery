/**
 * A remote executor that runs each job in a fresh container — so a hostile
 * job meets a disposable sandbox, not the executor.
 *
 * ```bash
 * bun 09-integrations/remote-executor-container.ts   # needs Docker and oven/bun:1
 * ```
 *
 * `createRemoteExecutor({ handlers })` runs jobs in the executor's own
 * process, beside its secret and its files. With `target` instead, every
 * attempt runs a processor file in a container started for it: no network,
 * nothing from the executor's environment, a read-only root filesystem, an
 * unprivileged user. The executor keeps the protocol (the signature, the
 * idempotency store, the slots and the time limit), and the job's result,
 * log and progress come back in its answer.
 *
 * A real deployment builds an image holding the app (`FROM oven/bun`, the app
 * and its dependencies installed). Here a stock `oven/bun:1` runs this
 * checkout, mounted read-only at its own path. Without Docker or the image the
 * example says so and skips.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { remoteExecutorTarget } from "@bunnery/jobs";
import { createRemoteExecutor, signEnvelope } from "@bunnery/jobs/remote";
import { check, checkEqual, summary } from "../shared/check";
import { show, title } from "../shared/console";

const IMAGE = "oven/bun:1";

/** Why this machine cannot run containers, or `undefined` when it can. */
function missing(): string | undefined {
  const docker = Bun.which("docker");
  if (!docker) {
    return "docker is not on PATH";
  }
  const version = Bun.spawnSync([docker, "version"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  if (version.exitCode !== 0) {
    return "Docker is not reachable";
  }
  const image = Bun.spawnSync([docker, "image", "inspect", IMAGE], {
    stdout: "ignore",
    stderr: "ignore",
  });
  return image.exitCode === 0
    ? undefined
    : `the image ${IMAGE} is not present (docker pull ${IMAGE})`;
}

const why = missing();
if (why) {
  console.log(`skipped: ${why}`);
  process.exit(0);
}

title("A remote executor with a container target");

// The executor's own secret, which a job must never see.
const secret = "example-secret-not-a-real-one-0123456789";
process.env.BUN_JOBS_SECRET = secret;

// A file of the executor's own that the job will try to overwrite. Under the
// checkout rather than /tmp, which snap Docker cannot read.
const checkout = resolve(import.meta.dir, "..", "..", "..");
const hostFile = join(import.meta.dir, `.executor-file-${process.pid}.txt`);
writeFileSync(hostFile, "the executor's own data");

const target = remoteExecutorTarget({
  target: {
    kind: "container",
    image: IMAGE,
    pull: "never",
    mounts: [{ source: checkout, target: checkout }], // read-only by default
    // Snap Docker's AppArmor profile is the one that allows no-new-privileges.
    ...((Bun.which("docker") ?? "").startsWith("/snap/")
      ? { security: { apparmor: "snap.docker.dockerd" } }
      : {}),
  },
  processor: join(import.meta.dir, "processors", "untrusted.ts"),
  names: ["render"],
});
// The engine, the image and a probe container, before serving anything.
await target.prepare();

const executor = createRemoteExecutor({ secret, target });
const server = Bun.serve({ port: 0, idleTimeout: 255, fetch: executor });

try {
  // What a gateway sends: one signed `invoke` carrying one job.
  const now = Date.now();
  const body = JSON.stringify({
    v: 1,
    op: "invoke",
    id: "inv-1",
    now,
    deadlineAt: now + 60_000,
    namespace: "examples",
    queue: "templates",
    worker: { id: "gateway-worker", key: "examples.templates" },
    jobs: [
      {
        id: "job-1",
        name: "render",
        data: { hostFile },
        attempt: 1,
        idempotencyKey: "examples:templates:job-1:1",
        fence: `lock-1:${now}`,
        delivery: 1,
      },
    ],
  });
  const response = await fetch(`http://127.0.0.1:${server.port}/`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "bun-jobs-signature": await signEnvelope(body, {
        direction: "request",
        secret,
      }),
    },
  });
  const { outcomes } = (await response.json()) as {
    outcomes: { status: string; result: Record<string, unknown> }[];
  };
  const [outcome] = outcomes;
  show("what the hostile job got", outcome?.result);

  checkEqual("the job ran and answered", outcome?.status, "completed");
  checkEqual("it ran as nobody", outcome?.result.uid, 65534);
  checkEqual(
    "it never saw the executor's secret",
    outcome?.result.secret,
    null,
  );
  check(
    "it had no network",
    outcome?.result.network !== "reached",
    outcome?.result,
  );
  check(
    "it could not overwrite the executor's file",
    outcome?.result.overwrite !== "allowed",
    outcome?.result,
  );
  checkEqual(
    "the executor's file is unchanged",
    await Bun.file(hostFile).text(),
    "the executor's own data",
  );
} finally {
  await server.stop(true);
  await target.close();
  rmSync(hostFile, { force: true });
}

summary();
