import { afterAll, expect, test } from "bun:test";
import {
  assertConformance,
  conformRemoteExecutor,
  spawnExecutor,
} from "@bunnery/jobs/remote/testing";

const secret = "replace-me-with-32-random-characters";
const command = ["bun", "executor.ts"];

// Starts the executor as its own process, as in production.
function start(env: Record<string, string> = {}) {
  return spawnExecutor({
    command,
    env: { EXECUTOR_SECRET: secret, ...env },
  });
}

const executor = await start();
afterAll(() => executor.kill());

test("the executor keeps the protocol", async () => {
  const report = await conformRemoteExecutor({
    url: executor.url,
    secret,
    echoName: "echo",
    handlers: {
      progress: "progress",
      fail: "fail",
      fatal: "fatal",
      slow: "slow",
    },
    process: { executor, spawn: start },
    e2e: true,
  });
  console.log(report.toMarkdown());
  assertConformance(report);
  expect(report.checks.length).toBeGreaterThan(0);
}, 120_000);
