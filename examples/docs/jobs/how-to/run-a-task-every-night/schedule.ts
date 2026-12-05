import { BunQueue } from "@kingsleyweb/bun-jobs";

const tasks = new BunQueue("tasks", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

await tasks.add(
  "clean-up",
  { days: 30 },
  {
    repeat: {
      cron: "0 2 * * *", // 2:00 every night
      tz: "Europe/London",
      key: "nightly-clean-up",
    },
    attempts: 3,
  },
);

const series = await tasks.listRepeatables();
const keys = series.map((s) => s.key);
console.log(`Series: ${keys.join(", ")}`);
await tasks.close();
