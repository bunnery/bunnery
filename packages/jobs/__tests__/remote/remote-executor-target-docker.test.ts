import type { ContainerTarget } from "../../lib/index";
import type { RemoteExecutorFileTarget } from "../../lib/remote/host/target";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { noopLogger } from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import { createRemoteExecutor } from "../../lib/remote";
import { remoteExecutorTarget } from "../../lib/remote/host/target";
import { buildChildEnv } from "../../lib/shared/childEnv";
import {
  invoke,
  job,
  read,
  SECRET,
  signedPost,
} from "../helpers/remoteExecutor";

/**
 * A hostile job reaching a remote executor whose target is a real container:
 * the job reads the executor's environment, reaches for the network and the
 * engine's socket, and writes the executor's files, and gets none of it.
 *
 * Needs a Docker the current user can reach and the `oven/bun:1` image
 * (`I1_TEST_IMAGE` overrides it); without either, every test here **skips,
 * and says why** on stderr. The repo is bind-mounted read-only at its own
 * path, so the image needs nothing installed. Every container is labelled
 * with its target's own key, and only those are removed.
 */

const IMAGE = process.env.I1_TEST_IMAGE ?? "oven/bun:1";
const ROOT = resolve(import.meta.dir, "..", "..", "..", "..");
const HOSTILE = join(import.meta.dir, "fixtures", "target-hostile.ts");
const PROCESSOR = join(import.meta.dir, "fixtures", "target-processor.ts");

/** Runs `docker` with an explicit environment, as the target does. */
function docker(args: string[]): {
  code: number;
  stdout: string;
  stderr: string;
} {
  const env = buildChildEnv({
    passEnv: ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"],
  });
  const path = Bun.which("docker", { PATH: env.PATH ?? "" });
  if (!path) {
    return { code: 127, stdout: "", stderr: "docker is not on PATH" };
  }
  const result = Bun.spawnSync([path, ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode ?? -1,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

/** Why the suite cannot run here, or `undefined` when it can. */
const skipReason = (() => {
  const version = docker(["version", "--format={{.Server.Version}}"]);
  if (version.code !== 0) {
    return `no reachable Docker (${version.stderr.trim() || `exit ${version.code}`})`;
  }
  if (docker(["image", "inspect", "--format={{.Id}}", IMAGE]).code !== 0) {
    return `the image ${IMAGE} is not present (docker pull ${IMAGE})`;
  }
  return undefined;
})();

if (skipReason) {
  // eslint-disable-next-line no-console -- the output is what the test reads
  console.warn(
    `[remote-executor-target-docker.test.ts] SKIPPED, every test: ${skipReason}`,
  );
}

/** Snap Docker: its AppArmor profile breaks no-new-privileges under docker-default. */
const SNAP = (Bun.which("docker") ?? "").startsWith("/snap/");

/** The container target every test starts from: the repo mounted at its own path. */
function container(): ContainerTarget {
  return {
    kind: "container",
    image: IMAGE,
    pull: "never",
    closeTimeout: 2000,
    mounts: [{ source: ROOT, target: ROOT }],
    ...(SNAP ? { security: { apparmor: "snap.docker.dockerd" } } : {}),
  };
}

/** Every target this run built, closed and its containers removed at the end. */
const targets: RemoteExecutorFileTarget[] = [];
/** A file of the executor's own, under the repo (snap Docker cannot read /tmp). */
const HOST_FILE = join(import.meta.dir, `.target-docker-${process.pid}.txt`);

afterAll(async () => {
  for (const target of targets) {
    await target.close({ force: true }).catch(() => undefined);
    const ids = docker([
      "ps",
      "--all",
      "--quiet",
      `--filter=label=bun-jobs.worker-key=${target.id}`,
    ])
      .stdout.split("\n")
      .filter(Boolean);
    if (ids.length > 0) {
      docker(["rm", "--force", ...ids]);
    }
  }
  rmSync(HOST_FILE, { force: true });
}, 60_000);

/** Sends one invoke and answers its first outcome. */
async function runOne(
  executor: ReturnType<typeof createRemoteExecutor>,
  sent: ReturnType<typeof job>,
) {
  const answer = await read(
    await executor(await signedPost("http://executor.test/", invoke([sent]))),
  );
  expect(answer.status).toBe(200);
  return answer.body.outcomes[0] as Record<string, any>;
}

describe.skipIf(skipReason !== undefined)(
  "a remote executor's container target, on a real engine",
  () => {
    it("runs a hostile job in a container that has no secret, no network, no socket and no write to the host", async () => {
      process.env.I4_EXECUTOR_SECRET = "s3cret-the-job-must-not-see";
      writeFileSync(HOST_FILE, "original");
      const target = remoteExecutorTarget({
        target: container(),
        processor: HOSTILE,
        logger: noopLogger,
      });
      targets.push(target);
      await target.prepare();
      const executor = createRemoteExecutor({ secret: SECRET, target });
      try {
        const outcome = await runOne(
          executor,
          job({
            name: "steal",
            data: { secretName: "I4_EXECUTOR_SECRET", hostFile: HOST_FILE },
          }),
        );
        expect(outcome).toMatchObject({
          status: "completed",
          result: {
            uid: 65534,
            secret: null,
            dockerSocket: "ENOENT",
            writeRoot: expect.stringMatching(/^E(?:ROFS|ACCES|PERM)$/),
            writeHostFile: expect.stringMatching(/^E(?:ROFS|ACCES|PERM)$/),
          },
        });
        expect(outcome.result.network).not.toBe("reached");
        expect(readFileSync(HOST_FILE, "utf8")).toBe("original");
        // Each attempt's container is gone once it has answered.
        const left = docker([
          "ps",
          "--all",
          "--quiet",
          `--filter=label=bun-jobs.worker-key=${target.id}`,
        ]).stdout.trim();
        expect(left).toBe("");
      } finally {
        delete process.env.I4_EXECUTOR_SECRET;
      }
    }, 180_000);

    it("answers the processor's result, log and progress from inside the container", async () => {
      const target = remoteExecutorTarget({
        target: container(),
        processor: PROCESSOR,
        logger: noopLogger,
      });
      targets.push(target);
      const executor = createRemoteExecutor({ secret: SECRET, target });
      const outcome = await runOne(executor, job({ name: "echo", data: 7 }));
      expect(outcome).toMatchObject({
        status: "completed",
        progress: 50,
        result: { data: 7, mode: "container", queue: { ns: "ns", queue: "q" } },
      });
      const lines = outcome.logs.map((log: { line: string }) => log.line);
      expect(lines).toContain("stdout from the target");
      expect(lines).toContain("echo 7");
    }, 180_000);
  },
);
