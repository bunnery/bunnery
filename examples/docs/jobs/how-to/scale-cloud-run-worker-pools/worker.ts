import process from "node:process";
import { BunJobs, runSummoned } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: {
    type: "sql",
    url: process.env.JOBS_URL ?? "sqlite://jobs.db",
  },
});

const worker = jobs.worker<{ to: string }>("emails", async (job) => {
  await Bun.sleep(100); // pretend to send it
  console.log(`Sent to ${job.data.to}`);
});

console.log("Worker started");
// A worker pool starts an instance that exits again, so
// the worker keeps running while the queue is empty. On
// SIGTERM it stops taking jobs and finishes within 10 s,
// the grace Cloud Run gives before it kills the instance.
await runSummoned(worker, { mode: "until-stopped" });
