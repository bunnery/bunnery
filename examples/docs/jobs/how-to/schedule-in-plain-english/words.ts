import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
jobs.define("sendDigest", () => "sent");

// Once, at a date in words. chrono-node reads it.
const once = await jobs.run("sendDigest").on("in 2 days at noon").start();
console.log(`Once: ${once.state}`);

// Series, in words. Each phrase is also the series' key.
const phrases = [
  "every 2 weeks starting in 3 days",
  "every day at 9am",
  "every weekday at 8:30",
];
for (const phrase of phrases) {
  await jobs.schedule("sendDigest").every(phrase).unique(phrase).start();
}

// What each phrase was read as.
const series = await jobs.queue("jobs").listRepeatables();
for (const phrase of phrases) {
  const one = series.find((s) => s.key === phrase);
  const days = (one?.every ?? 0) / 86_400_000;
  const interval = `every ${days} day${days === 1 ? "" : "s"}`;
  console.log(`${phrase}: ${one?.cron ?? interval}`);
}

// When the first fortnightly digest is due, from now.
const fortnightly = series.find((s) => s.key === phrases[0]);
const wait = (fortnightly?.nextRunAt ?? 0) - Date.now();
console.log(`First fortnightly in: ${Math.round(wait / 86_400_000)} days`);
await jobs.close();
