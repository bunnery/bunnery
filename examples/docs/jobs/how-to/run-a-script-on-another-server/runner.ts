import type { Report, ReportArgs } from "./report";
import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// Your app: it keeps the schedule and the history.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const nightly = jobs.remoteRunner<ReportArgs, Report>(
  "nightly-report",
  {
    url: "http://127.0.0.1:4000/",
    secret:
      process.env.EXECUTOR_SECRET ?? "replace-me-with-at-least-32-characters",
  },
  { schedule: "0 2 * * *", args: { day: "today" }, timeout: 60_000 },
);
nightly.on("finished", (run, result) => {
  console.log(`${run.mode} run: ${result.rows} rows for ${result.day}`);
});
await nightly.start();

// Run it now, as well as at 2:00.
const answer = await nightly.trigger({ args: { day: "2026-12-25" } });
console.log(`trigger: ${answer.outcome}`);

// Wait for the run to finish, then read it back.
const done = Promise.withResolvers<void>();
nightly.once("finished", () => done.resolve());
await done.promise;
const [last] = await nightly.history(1);
console.log(`history: ${last?.status}, ${last?.logLines ?? 0} log line`);
await nightly.stop();
await jobs.close();
