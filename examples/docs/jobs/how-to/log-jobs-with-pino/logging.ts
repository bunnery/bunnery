import type { LogEvent } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";

// Your own sink: one JSON line per record. It leaves out the
// time and the worker's id, which change on every run.
function sink(event: LogEvent) {
  const { workerId: _workerId, ...bound } = event.bindings ?? {};
  const { level, message, fields } = event;
  const line = { level, message, ...bound, ...fields };
  console.log(JSON.stringify(line));
}

// pino, winston, consola and others are accepted as they are.
const jobs = new BunJobs({ namespace: "my-app", logger: sink });

jobs.define<{ to: string }>(
  "invoice",
  async (job, ctx) => {
    // Bound to this job: its queue, id and name come along.
    ctx.logger.info("rendering", { attempt: ctx.attempt });
    if (ctx.attempt === 1) throw new Error("the printer is busy");
    ctx.logger.info("sent", { to: job.data.to });
  },
  { attempts: 2 },
);

const worker = await jobs.start();
const done = new Promise<void>((resolve) => {
  worker.once("completed", () => resolve());
});
const to = "ada@example.com";
await jobs.now("invoice", { to }, { jobId: "inv-1001" });
await done;
await jobs.close();
