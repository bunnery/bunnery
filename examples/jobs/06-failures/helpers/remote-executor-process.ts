/**
 * A remote executor in a process of its own, so that `http-frozen.ts` and
 * `http-stream-frozen.ts` can stop it with `SIGSTOP`, the way a paused
 * container, a VM frozen for a snapshot or a debugger stops one: the process
 * keeps its port and the kernel still accepts connections to it, but nothing
 * answers.
 *
 * Its one job, `render`, waits `data.ms` (default 60 s) and answers
 * `{ by: <its name> }`. Each start is printed as a JSON line, with the
 * attempt number, so the parent sees where and how often a job ran.
 *
 * Not meant to be run on its own: everything arrives through the
 * environment (`EXECUTOR_SECRET`, `EXECUTOR_NAME`, `EXECUTOR_HEARTBEAT_MS`).
 */
import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const name = process.env.EXECUTOR_NAME ?? "executor";

/** Prints one JSON line for the parent to read. */
function report(line: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

const executor = createRemoteExecutor({
  secret: process.env.EXECUTOR_SECRET!,
  name,
  // How often a streamed answer carries a heartbeat: the worker's
  // `heartbeat.keepaliveMs` should match it.
  heartbeatMs: Number(process.env.EXECUTOR_HEARTBEAT_MS ?? "1000"),
  handlers: {
    render: async (job, ctx) => {
      report({ ran: job.id, attempt: job.attemptsMade, by: name });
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

// `serveHttp` turns Bun's idle timer off for the executor's requests, since
// a job's answer may be silent for as long as the job runs.
const server = serveHttp(executor, {
  hostname: "127.0.0.1",
  port: 0,
  path: "/jobs",
});
report({ listening: `${server.url}` });
