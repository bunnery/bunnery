import type { Subprocess } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { BunJobs } from "@bunnery/jobs";

let dir = "";
let env: Record<string, string> = {};
const consumers: Subprocess<"ignore", "pipe", "inherit">[] = [];

// Starts a script with the test's database, and waits for it to say "ready".
async function start(script: string) {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, script)], {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = child.stdout.getReader();
  const { value } = await reader.read();
  expect(new TextDecoder().decode(value)).toContain("ready");
  reader.releaseLock();
  return child;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "jobs-test-"));
  env = { ...process.env, JOBS_DB: join(dir, "jobs.db") };
  consumers.push(await start("consumer.ts"), await start("consumer.ts"));
});

afterAll(async () => {
  for (const child of consumers) child.kill("SIGTERM");
  await Promise.all(consumers.map((child) => child.exited));
  await rm(dir, { recursive: true, force: true });
});

test("two workers run each job exactly once", async () => {
  const producer = Bun.spawn(
    [process.execPath, join(import.meta.dir, "producer.ts")],
    { env },
  );
  expect(await producer.exited).toBe(0);

  const jobs = new BunJobs({
    namespace: "orders",
    driver: { type: "sql", url: `sqlite://${env.JOBS_DB}` },
  });
  const orders = jobs.queue<{ order: number }, number>("orders");
  while ((await orders.count("completed")) < 40) await Bun.sleep(50);

  const done = await orders.list("completed", { limit: 100 });
  expect(done).toHaveLength(40);
  expect(new Set(done.map((job) => job.id)).size).toBe(40);
  expect(done.every((job) => job.attemptsMade === 1)).toBe(true);
  // Each job answered the pid of the worker that ran it: one of the two.
  const pids = consumers.map((child) => child.pid);
  expect(done.every((job) => pids.includes(job.returnValue ?? 0))).toBe(true);
  await jobs.close();
}, 30_000);
