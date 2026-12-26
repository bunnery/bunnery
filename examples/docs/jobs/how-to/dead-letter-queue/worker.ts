import process from "node:process";
import { BunQueueWorker, UnrecoverableJobError } from "@bunnery/jobs";
import type { Charge } from "./queue";
import { deadQueue, options, payments } from "./queue";

// Run with BANK_UP=1 once the bank answers again.
const bankUp = process.env.BANK_UP === "1";

// Ids make a second run add nothing new.
const retry = { attempts: 2, backoff: 100 };
const charges: [string, Charge][] = [
  ["charge-1", { amount: 25, card: "ok" }],
  ["charge-2", { amount: 40, card: "expired" }],
  ["charge-3", { amount: 15, card: "ok" }],
];
for (const [jobId, data] of charges) {
  await payments.add("charge", data, { ...retry, jobId });
}

const worker = new BunQueueWorker<Charge>(
  "payments",
  (job) => {
    if (job.data.card === "expired") {
      throw new UnrecoverableJobError("the card has expired");
    }
    if (job.id === "charge-3" && !bankUp) {
      throw new Error("bank not answering");
    }
    console.log(`Charged ${job.data.amount} (${job.id})`);
  },
  { ...options, concurrency: 1, deadLetterQueue: deadQueue },
);
worker.on("dead", (job) => console.log(`Dead: ${job.id}`));

// Stop once nothing is left to try: this is a demo.
async function stopWhenDone() {
  const { waiting, delayed, failed, active } = await payments.count();
  if (waiting + delayed + failed + active === 0) {
    await worker.close();
  }
}
worker.on("drained", () => void stopWhenDone());

await worker.run();
await payments.close();
