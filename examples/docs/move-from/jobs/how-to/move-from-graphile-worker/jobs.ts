import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

interface Invoice {
  order: number;
}

// Graphile Worker's connectionString. With your Postgres, set
// DATABASE_URL; without it, a SQLite file stands in.
const url = process.env.DATABASE_URL ?? "sqlite://jobs.db";
const jobs = new BunJobs({
  namespace: "shop",
  driver: { type: "sql", url },
});

// Graphile Worker: taskList: { send_invoice: ... }
jobs.define<Invoice>("send_invoice", async (job, ctx) => {
  const line = `Invoiced order ${job.data.order}`;
  await ctx.log(line); // Graphile Worker: helpers.logger
  console.log(line);
});

// Graphile Worker: jobKeyMode: "unsafe_dedupe"
const first = await jobs.now(
  "send_invoice",
  { order: 1001 },
  { jobId: "invoice-1001" },
);
const again = await jobs.now(
  "send_invoice",
  { order: 1001 },
  { jobId: "invoice-1001" },
);
console.log(`Added twice, stored once: ${first.id === again.id}`);

// Graphile Worker: a jobKey in the default "replace" mode,
// runAt 30 s away. Each add replaces the data and pushes the
// job back; it runs 30 s after the last one.
for (const order of [1002, 1003]) {
  await jobs.now(
    "send_invoice",
    { order },
    {
      debounce: { id: "invoice-latest", ttl: "30 seconds" },
      attempts: 5, // maxAttempts: 5
    },
  );
}

// Graphile Worker: crontab "0 2 * * * send_invoice"
const invoices = jobs.queue("jobs");
await invoices.add(
  "send_invoice",
  { order: 0 },
  { repeat: { cron: "0 2 * * *", tz: "UTC", key: "nightly" } },
);

// Graphile Worker: run({ concurrency: 5, ... })
const worker = await jobs.start({ concurrency: 5 });
await new Promise((resolve) => worker.once("completed", resolve));
const counts = await invoices.count();
console.log(`Waiting for later: ${counts.delayed}`);
await jobs.close();
