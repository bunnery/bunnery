import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const reports = jobs.queue("reports");

// Waits for the job to settle, then says how it ended.
for (;;) {
  const job = await reports.getJob("report-1");
  if (job?.state === "completed" || job?.state === "failed") {
    console.log(`${job.id}: ${job.state}, ${String(job.returnValue)}`);
    console.log(`attempts: ${job.attemptsMade}`);
    break;
  }
  await Bun.sleep(200);
}
await jobs.close();
