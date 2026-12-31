import { expect, test } from "bun:test";
import process from "node:process";
import {
  assertConformance,
  conformRemoteExecutor,
  spawnExecutor,
} from "@bunnery/jobs/remote/testing";

const secret = "replace-me-with-32-random-characters";
const name = `executor-under-test-${process.pid}`;

// Bounds the container's life from inside it, and passes SIGTERM on.
const watchdog = await Bun.file("watchdog.sh").text();

// How each control signal reaches a container: docker's own commands.
const dockerArgs = {
  SIGSTOP: ["pause", name],
  SIGCONT: ["unpause", name],
  SIGTERM: ["kill", "--signal", "TERM", name],
  SIGKILL: ["kill", name],
};

const stderr: string[] = [];
const decoder = new TextDecoder();

const executor = await spawnExecutor({
  command: [
    "docker",
    "run",
    "--rm",
    "--init",
    "-i",
    "--name",
    name,
    "--network",
    "host",
    "-e",
    "EXECUTOR_SECRET",
    "-v",
    `${process.cwd()}:/app`,
    "-w",
    "/app",
    "oven/bun:1",
    "sh",
    "-c",
    watchdog,
    "sh",
    "120",
    "bun",
    "executor.ts",
  ],
  env: { EXECUTOR_SECRET: secret },
  readyTimeoutMs: 60_000,
  // The kit cannot signal a container by pid: docker does it.
  signal: async (signal) => {
    const args = dockerArgs[signal];
    await Bun.spawn(["docker", ...args], { stdout: "ignore" }).exited;
  },
  // Each chunk of the container's stderr, as it arrives.
  onStderr: (chunk) => stderr.push(decoder.decode(chunk)),
});

test("the container's executor conforms", async () => {
  const report = await conformRemoteExecutor({
    url: executor.url,
    secret,
    echoName: "echo",
  });
  assertConformance(report);
}, 60_000);

test("a frozen container answers nothing, and thaws", async () => {
  const health = `${new URL(executor.url).origin}/healthz`;
  const answers = () =>
    fetch(health, { signal: AbortSignal.timeout(1_000) }).then(
      (response) => response.ok,
      () => false,
    );
  await executor.freeze();
  expect(await answers()).toBe(false);
  await executor.thaw();
  expect(await answers()).toBe(true);
});

test("a stop drains it, and exits 0", async () => {
  await executor.stop();
  expect(await executor.exited).toBe(0);
  expect(stderr.join("")).toContain("draining");
}, 30_000);
