import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

const worker = jobs.worker<{ to: string }>(
  "invoices",
  async (job) => {
    await Bun.sleep(100); // pretend to send the invoice
    console.log(`Invoice sent to ${job.data.to}`);
  },
  { concurrency: 2 },
);
void worker.run();
console.log("Waiting for invoices");
