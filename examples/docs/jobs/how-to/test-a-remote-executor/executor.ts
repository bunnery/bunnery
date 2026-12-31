import process from "node:process";
import { UnrecoverableJobError } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

// The settings the kit varies, read as the kit names them.
const env = process.env;
const secrets = (env.EXECUTOR_SECRET ?? "").split(",");
const setting = (name: string, fallback: number) =>
  Number(env[name] ?? fallback);

/** Waits `ms`, or less when `signal` aborts. */
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      done();
    });
  });
}

/** What the kit's line names: the job and its attempt. */
interface Started {
  id: string;
  attemptsMade: number;
}

/** The line the kit reads to see that a handler started. */
function ran(name: string, job: Started) {
  const { id, attemptsMade: attempt } = job;
  const at = Date.now();
  const line = { ran: name, job: id, attempt, at };
  console.log(JSON.stringify(line));
}

type Failing = RemoteJob<{ message?: string } | null>;
type SlowData = { ms?: number; everyMs?: number } | null;
type Slow = RemoteJob<SlowData>;

const executor = createRemoteExecutor({
  secret: secrets,
  maxConcurrency: setting("EXECUTOR_MAX_CONCURRENCY", 64),
  heartbeatMs: setting("EXECUTOR_HEARTBEAT_MS", 5_000),
  // One handler for each role the kit checks.
  handlers: {
    echo: (job) => {
      ran("echo", job);
      return job.data;
    },
    progress: async (job) => {
      ran("progress", job);
      await job.updateProgress(50);
      await job.log("half way");
      return { done: true };
    },
    fail: (job: Failing) => {
      ran("fail", job);
      throw new Error(job.data?.message ?? "failed");
    },
    fatal: (job) => {
      ran("fatal", job);
      throw new UnrecoverableJobError("fatal");
    },
    slow: async (job: Slow, ctx) => {
      ran("slow", job);
      const { signal } = ctx;
      const ms = job.data?.ms ?? 1_000;
      const every = job.data?.everyMs;
      const start = Date.now();
      let next = every ?? ms;
      while (Date.now() - start < ms && !signal.aborted) {
        await pause(Math.min(every ?? ms, 50), signal);
        const elapsed = Date.now() - start;
        if (every !== undefined && elapsed >= next) {
          next += every;
          const done = Math.min(99, (elapsed / ms) * 100);
          await job.updateProgress(done);
        }
      }
      if (signal.aborted) throw new Error("cancelled");
      return { slept: ms };
    },
  },
});

const server = serveHttp(executor, {
  hostname: "127.0.0.1",
  port: setting("PORT", 0),
  path: "/jobs",
});
// The line spawnExecutor() waits for.
console.log(JSON.stringify({ listening: `${server.url}` }));

/** Drains: finishes what runs, takes nothing new, exits. */
async function stop() {
  const grace = "EXECUTOR_DRAIN_GRACE_MS";
  await executor.drain({ graceMs: setting(grace, 30_000) });
  await server.stop();
  process.exit(0);
}
process.on("SIGTERM", () => void stop());
