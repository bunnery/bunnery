import process from "node:process";
import { BunQueueWorker } from "@bunnery/jobs";

const url = process.env.DATABASE_URL ?? "";

export const worker = new BunQueueWorker(
  "invoices",
  (job) => console.log(`Sent ${job.id}`),
  {
    namespace: "my-app",
    driver: { type: "sql", url, notify: false },
    pollInterval: 200, // how long between looks for a job
  },
);
