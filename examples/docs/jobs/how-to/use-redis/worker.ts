import process from "node:process";
import { BunQueueWorker } from "@bunnery/jobs";
import { options } from "./queue";

const worker = new BunQueueWorker<{ to: string }>(
  "emails",
  (job) => console.log(`Sent a ${job.name} email to ${job.data.to}`),
  options,
);

console.log("Waiting for jobs. Press Ctrl+C to stop.");
process.on("SIGINT", () => void worker.close());
await worker.run();
