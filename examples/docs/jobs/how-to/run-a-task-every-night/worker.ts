import process from "node:process";
import { BunQueueWorker } from "@kingsleyweb/bun-jobs";

const worker = new BunQueueWorker<{ days: number }>(
  "tasks",
  async (job) => {
    console.log(`Cleaning up after ${job.data.days} days`);
    await Bun.sleep(100); // pretend to delete old rows
  },
  {
    namespace: "my-app",
    driver: { type: "sql", url: "sqlite://jobs.db" },
  },
);

process.on("SIGTERM", () => void worker.close());
console.log("Waiting for 2:00. Press Ctrl+C to stop.");
await worker.run();
