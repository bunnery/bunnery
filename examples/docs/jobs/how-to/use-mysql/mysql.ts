import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// mysql://… for MySQL, mariadb://… for MariaDB.
const url =
  process.env.DATABASE_URL ?? "mysql://user:password@127.0.0.1:3306/app";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url, tablePrefix: "jobs_" },
});

// Resolves once both invoices are sent.
const bothSent = Promise.withResolvers<void>();
let sent = 0;
jobs.define<{ order: number }>("send-invoice", async (job) => {
  console.log(`Invoice sent for order ${job.data.order}`);
  if (++sent === 2) bothSent.resolve();
});

await jobs.start();
await jobs.now("send-invoice", { order: 1001 });
await jobs.now("send-invoice", { order: 1002 });
await bothSent.promise;
await jobs.close();
