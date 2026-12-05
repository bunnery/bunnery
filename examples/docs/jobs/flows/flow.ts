import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
} from "@kingsleyweb/bun-jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

// The children count orders; the parent adds them up.
const counter = new BunQueueWorker<{ day: string }, number>(
  "fetch",
  (job) => {
    console.log(`Counting orders on ${job.data.day}`);
    return job.data.day === "monday" ? 12 : 30;
  },
  options,
);

const reporter = new BunQueueWorker(
  "reports",
  async (job) => {
    const values = await job.getChildrenValues();
    const counts = Object.values(values) as number[];
    const total = counts.reduce((sum, n) => sum + n, 0);
    console.log(`Report: ${total} orders this week`);
    void counter.close();
    void reporter.close();
  },
  options,
);

const reports = new BunQueue("reports", options);
const flow = await reports.addFlow({
  name: "weekly-report",
  data: {},
  children: [
    {
      name: "count",
      data: { day: "monday" },
      queue: "fetch",
    },
    {
      name: "count",
      data: { day: "tuesday" },
      queue: "fetch",
    },
  ],
});
console.log(`The report job is ${flow.job.state}`);

await Promise.all([counter.run(), reporter.run()]);
await reports.close();
