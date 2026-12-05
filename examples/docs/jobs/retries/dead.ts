import type { DeadLetter } from "@kingsleyweb/bun-jobs";
import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
  UnrecoverableJobError, // means "do not try again"
} from "@kingsleyweb/bun-jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };
const deadQueue = "payments-dead";

const payments = new BunQueue("payments", options);
const card = { card: "expired" };
await payments.add("charge", card, { attempts: 5 });

const worker = new BunQueueWorker(
  "payments",
  () => {
    // Trying again cannot help, so give up now.
    throw new UnrecoverableJobError("the card has expired");
  },
  { ...options, deadLetterQueue: deadQueue },
);

worker.on("dead", (job) => {
  console.log(`Gave up after ${job.attemptsMade} try`);
  void worker.close();
});

await worker.run();

const letters = new BunQueue<DeadLetter>(deadQueue, options);
const [letter] = await letters.list("waiting");
const reason = letter?.data.failedReason.message;
console.log(`Dead letter: ${letter?.name}, ${reason}`);
await letters.close();
await payments.close();
