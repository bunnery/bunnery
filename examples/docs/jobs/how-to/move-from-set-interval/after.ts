import { BunJobs } from "@bunnery/jobs";

// After: the schedule is stored, so every server shares it.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

jobs.define("sendReport", async () => {
  console.log("Report sent");
});

// The same key on every start, so there is only one series,
// and a restart keeps its next run where it was.
await jobs
  .schedule("sendReport")
  .every("1 hour")
  .unique("hourly-report")
  .start();

await jobs.start(); // the worker; the app keeps running

const series = await jobs.queue("jobs").listRepeatables();
const wait = (series[0]?.nextRunAt ?? 0) - Date.now();
console.log(`Series: ${series.length}`);
console.log(`Next report in about ${Math.round(wait / 60_000)} minutes`);
await jobs.close();
