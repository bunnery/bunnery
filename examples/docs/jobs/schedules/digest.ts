import { BunQueue } from "@kingsleyweb/bun-jobs";

const reports = new BunQueue("reports", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

await reports.add(
  "weekly-digest",
  {},
  {
    repeat: {
      cron: "0 9 * * 1",
      tz: "Europe/London",
      key: "weekly-digest",
    },
  },
);
await reports.close();
