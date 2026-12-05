import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
} from "@kingsleyweb/bun-jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

const payments = new BunQueue("payments", options);
await payments.add(
  "charge",
  { amount: 25 },
  { attempts: 3, backoff: { type: "fixed", delay: 200 } },
);

const worker = new BunQueueWorker<{ amount: number }>(
  "payments",
  (_job, ctx) => {
    // The bank is down for the first two tries.
    if (ctx.attempt < 3) {
      throw new Error("bank not answering");
    }
    return "charged";
  },
  options,
);

worker.on("failed", (job, error) => {
  const tries = job.attemptsMade;
  console.log(`Try ${tries} failed: ${error.message}`);
});
worker.on("completed", (job) => {
  console.log(`Try ${job.attemptsMade}: charged`);
  void worker.close();
});

await worker.run();
await payments.close();
