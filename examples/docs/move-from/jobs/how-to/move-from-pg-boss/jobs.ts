import process from "node:process";
import { BunQueue, BunQueueWorker } from "@bunnery/jobs";

interface Invoice {
  order: number;
}

// pg-boss's connection string. With your Postgres, set
// DATABASE_URL; without it, a SQLite file stands in.
const url = process.env.DATABASE_URL ?? "sqlite://jobs.db";
const options = {
  namespace: "shop",
  driver: { type: "sql", url },
} as const;

// pg-boss: createQueue(name, { retryLimit, retryBackoff })
const invoices = new BunQueue<Invoice>("invoices", {
  ...options,
  defaultJobOptions: {
    attempts: 5, // retryLimit: 4, plus the first try
    backoff: { type: "exponential", delay: 1000 },
    deadLetter: "invoices-failed", // pg-boss: deadLetter
  },
});

// pg-boss: send(name, data, { singletonKey })
const first = await invoices.add(
  "invoice",
  { order: 1001 },
  { jobId: "invoice-1001" },
);
const again = await invoices.add(
  "invoice",
  { order: 1001 },
  { jobId: "invoice-1001" },
);
console.log(`Added twice, stored once: ${first.id === again.id}`);

// pg-boss: sendThrottled(name, data, null, 3600, key)
await invoices.add(
  "reminder",
  { order: 1002 },
  { throttle: { id: "reminder-1002", ttl: "1 hour" } },
);

// pg-boss: schedule(name, "0 2 * * *", data, { tz })
await invoices.add(
  "nightly",
  { order: 0 },
  {
    repeat: {
      cron: "0 2 * * *",
      tz: "Europe/London",
      key: "nightly-invoices",
    },
  },
);

// pg-boss: work(name, async ([job]) => ...)
const worker = new BunQueueWorker<Invoice>(
  "invoices",
  async (job) => {
    console.log(`${job.name}: order ${job.data.order}`);
  },
  options,
);
worker.on("drained", () => void worker.close());
await worker.run();
await invoices.close();
