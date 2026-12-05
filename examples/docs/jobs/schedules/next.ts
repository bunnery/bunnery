import { nextCronDate } from "@kingsleyweb/bun-jobs";

// Every day at 9:00 in the morning, London time.
const cron = "0 9 * * *";
const tz = "Europe/London";
let from = new Date("2026-03-27T12:00:00Z");

for (let i = 0; i < 3; i++) {
  const next = nextCronDate(cron, from, { tz });
  if (!next) break; // the timetable has ended
  console.log(next.toISOString());
  from = next;
}
