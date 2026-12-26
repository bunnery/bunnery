import process from "node:process";
import { BunQueueWorker } from "@bunnery/jobs";
import { options } from "./queue";

const worker = new BunQueueWorker<{ order: number }>(
  "invoices",
  (job) => console.log(`Sent the invoice for order ${job.data.order}`),
  options,
);

console.log("Waiting for jobs. Press Ctrl+C to stop.");
process.on("SIGINT", () => void worker.close());
await worker.run();
