import { upkeep } from "./upkeep";

// Every night at 3:00, one run for the whole schedule,
// however many times this script runs.
await upkeep.add(
  "refresh",
  {},
  {
    repeat: { cron: "0 3 * * *", tz: "UTC", key: "nightly" },
  },
);
const series = await upkeep.listRepeatables();
for (const { key, cron } of series) {
  console.log(`Scheduled: ${key}, ${cron}`);
}
await upkeep.close();
