import { BunQueueWorker } from "@kingsleyweb/bun-jobs";

const worker = new BunQueueWorker<{ to: string }, string>(
  "emails",
  async (job) => {
    console.log(`Sending a welcome email to ${job.data.to}`);
    await Bun.sleep(500); // pretend to talk to a mail server
    return "sent";
  },
  {
    namespace: "my-app",
    driver: { type: "file", root: "./jobs-data" },
  },
);

worker.on("completed", (job, result) => {
  console.log(`The ${job.name} job finished: ${result}`);
});

console.log("Waiting for jobs. Press Ctrl+C to stop.");
await worker.run();
