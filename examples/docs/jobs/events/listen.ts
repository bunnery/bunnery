import { BunQueueWorker } from "@kingsleyweb/bun-jobs";

const worker = new BunQueueWorker("emails", () => "sent", {
  namespace: "my-app",
  driver: { type: "memory" },
});

worker.on("active", (job) => {
  console.log(`started ${job.id}`);
});
worker.on("failed", (job, error) => {
  console.log(`${job.id} failed: ${error.message}`);
});
worker.on("dead", (job) => {
  console.log(`${job.id} gave up`);
});
