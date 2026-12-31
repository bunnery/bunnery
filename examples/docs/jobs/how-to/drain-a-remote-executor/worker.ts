import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const reports = jobs.queue("reports");
const worker = jobs.remoteWorker("reports", {
  url: "http://127.0.0.1:4000/",
  secret,
});

// The executor's first progress: it runs the job now.
let started = false;
worker.on("progress", (job) => {
  if (!started) console.log(`${job.id} running on the executor`);
  started = true;
});
const done = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.id}: ${String(result)}`);
  done.resolve();
});

await reports.add("report", {}, { jobId: "report-1" });
void worker.run();
await done.promise;
await worker.close();
await jobs.close();
