import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// Adds the jobs, then exits: the app's side.
const jobs = new BunJobs({
  namespace: "orders",
  driver: { type: "sql", url: `sqlite://${process.env.JOBS_DB}` },
});
const orders = jobs.queue<{ order: number }>("orders");
await orders.addBulk(
  Array.from({ length: 40 }, (_, order) => ({
    name: "ship",
    data: { order },
    opts: { jobId: `order-${order}` },
  })),
);
await jobs.close();
