import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// A replica set, majority writes, and a time limit on every
// operation, so one caught by a failover cannot wait forever.
const url =
  process.env.MONGODB_URL ??
  "mongodb://127.0.0.1:27017/app?replicaSet=rs0&w=majority&timeoutMS=10000";

const jobs = new BunJobs({
  namespace: "my-app",
  // syncSchema creates or updates the indexes on connect.
  driver: { type: "mongodb", url, syncSchema: true },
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
