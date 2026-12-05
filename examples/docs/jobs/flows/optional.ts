import { BunQueue } from "@kingsleyweb/bun-jobs";

const reports = new BunQueue("reports", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

await reports.addFlow({
  name: "weekly-report",
  data: {},
  children: [
    { name: "orders", data: {}, queue: "fetch" },
    {
      name: "refunds",
      data: {},
      queue: "fetch",
      // The report goes out without refunds if they fail.
      opts: { ignoreFailure: true, attempts: 3 },
    },
  ],
});
await reports.close();
