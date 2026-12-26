import { BunJobs } from "@bunnery/jobs";
import { sendAlert } from "./alert";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  publishEvents: true, // so watch.ts hears them too
});

interface Charge {
  order: number;
}

jobs.define<Charge>("charge", async (job) => {
  if (job.data.order === 7) throw new Error("card declined");
});

const worker = await jobs.start();
const alerted = Promise.withResolvers<void>();
// The worker's own alert: it fires once a job has used
// all its tries.
worker.on("dead", (job, error) => {
  // One worker runs every kind of job, so name the type.
  const { order } = job.data as Charge;
  const text = `order ${order} died: ${error.message}`;
  sendAlert(text)
    .then((status) => console.log(`Alert sent (${status}): ${text}`))
    // A webhook that is down must not take the worker with it.
    .catch((cause) => console.log(`Alert not sent: ${cause}`))
    .finally(() => alerted.resolve());
});

const retry = { attempts: 2, backoff: 0 };
await jobs.now("charge", { order: 7 }, retry);
await alerted.promise;
await jobs.close();
