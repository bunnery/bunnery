import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
  UnrecoverableJobError, // means "do not try again"
} from "@bunnery/jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

const payments = new BunQueue("payments", options);
const card = { card: "expired" };
await payments.add("charge", card, { attempts: 5 });

const worker = new BunQueueWorker(
  "payments",
  () => {
    // Trying again cannot help, so give up now.
    throw new UnrecoverableJobError("the card has expired");
  },
  options,
);

worker.on("dead", (job, error) => {
  const tries = job.attemptsMade;
  console.log(`Gave up after ${tries} try: ${error.message}`);
  void worker.close();
});

await worker.run();
await payments.close();
