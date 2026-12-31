import type { Args } from "./cleanup";
import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// An admin script: it defines no runner, and knows only the
// runner's id, the namespace and the store.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const cleanup = await jobs.runners.controller<Args, string>("nightly-cleanup");

const command = process.argv[2] ?? "info";
if (command === "pause") await cleanup.pause();
if (command === "resume") await cleanup.resume();
if (command === "reschedule") {
  await cleanup.updateSchedule({ cron: "30 4 * * *", tz: "UTC" });
}
if (command === "run") {
  const before = (await cleanup.stats()).success;
  const answer = await cleanup.trigger({ args: { days: 7 } });
  console.log(`run: ${answer.outcome}`);
  // The owner runs it; wait until its run is recorded.
  while ((await cleanup.stats()).success === before) await Bun.sleep(100);
  const [last] = await cleanup.history(1);
  // A result too large to store is kept as a summary, not a string.
  const result = typeof last?.result === "string" ? last.result : "not kept";
  console.log(`last run: ${last?.status}, ${result}`);
}

const { schedule, isPaused } = await cleanup.info();
const cron = schedule && "cron" in schedule ? schedule.cron : "none";
console.log(`schedule: ${cron}, paused: ${isPaused}`);
await jobs.close();
