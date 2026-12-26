/**
 * A remote executor in a process of its own, for `spawnExecutor()`: a test
 * can freeze it (SIGSTOP), thaw it (SIGCONT) or kill it, which no executor
 * in the test's own process allows.
 *
 * Its jobs: `quick` answers at once; `slow` waits `data.ms` (default 60 s)
 * or until it is cancelled. Each start is printed as a JSON line with its
 * time, so the test counts how many times, and when, a job ran here. Configured by the environment:
 * `EXECUTOR_SECRET`, `EXECUTOR_NAME`, `EXECUTOR_HEARTBEAT_MS`.
 */
import process from "node:process";
import { createRemoteExecutor } from "../../../lib/remote/index";
import { serveHttp } from "../../../lib/remote/serve/index";

const name = process.env.EXECUTOR_NAME ?? "spawned";
const heartbeat = Number(process.env.EXECUTOR_HEARTBEAT_MS ?? "1000");

/** Prints one JSON line for the test to read. */
function report(line: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

const executor = createRemoteExecutor({
  secret: process.env.EXECUTOR_SECRET!,
  name,
  heartbeatMs: heartbeat,
  handlers: {
    quick: async (job) => {
      report({
        ran: "quick",
        job: job.id,
        attempt: job.attemptsMade,
        at: Date.now(),
      });
      return { by: name };
    },
    slow: async (job, ctx) => {
      report({
        ran: "slow",
        job: job.id,
        attempt: job.attemptsMade,
        at: Date.now(),
      });
      const { ms = 60_000 } = (job.data ?? {}) as { ms?: number };
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        ctx.signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("cancelled"));
        });
      });
      return { by: name };
    },
  },
});

const server = serveHttp(executor, {
  hostname: "127.0.0.1",
  port: 0,
  path: "/jobs",
});
report({ listening: `${server.url}`, pid: process.pid });
