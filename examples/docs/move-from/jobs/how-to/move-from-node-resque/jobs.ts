import { BunQueue, BunQueueWorker } from "@bunnery/jobs";

interface Invoice {
  order: number;
}

// node-resque's connection becomes a store and a namespace.
// With Redis, as node-resque used:
// driver: { type: "redis", url: process.env.REDIS_URL }
const options = {
  namespace: "shop",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;

// node-resque: the Retry plugin, now the queue's defaults.
const invoices = new BunQueue<Invoice>("invoices", {
  ...options,
  defaultJobOptions: {
    attempts: 4, // retryLimit: 3, plus the first try
    backoff: 1000, // retryDelay: 1000
  },
});

// node-resque: enqueue("invoices", "sendInvoice", [1001]),
// once only, as the QueueLock plugin did.
const added: boolean[] = [];
for (let i = 0; i < 2; i++) {
  const job = await invoices.add(
    "sendInvoice",
    { order: 1001 },
    { jobId: "sendInvoice:1001", removeOnComplete: true },
  );
  added.push(job.wasAdded);
}
console.log(`Added: ${added.join(", ")}`);

// node-resque: enqueueIn(60_000, ...). No scheduler needed.
await invoices.add("sendInvoice", { order: 1002 }, { delay: 60_000 });

// node-resque: new Worker({ queues: ["invoices"] }, jobs)
const worker = new BunQueueWorker<Invoice, string>(
  "invoices",
  async (job) => `Invoiced order ${job.data.order}`,
  options,
);
worker.on("completed", (_job, result) => console.log(result));
worker.on("dead", (_job, error) => console.log(error.message));
worker.on("drained", () => void worker.close());
await worker.run();
console.log(`Delayed: ${await invoices.count("delayed")}`);
await invoices.close();
