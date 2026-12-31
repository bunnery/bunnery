import process from "node:process";
import { BunQueueWorker, UnrecoverableJobError } from "@bunnery/jobs";
import type { Email } from "./queue";
import { emails, options } from "./queue";

// BullMQ: new Worker("emails", processor, { concurrency })
const worker = new BunQueueWorker<Email, string>(
  "emails",
  async (job, ctx) => {
    if (!job.data.to.includes("@")) {
      // BullMQ: throw new UnrecoverableError(...)
      throw new UnrecoverableJobError("not an address");
    }
    await ctx.log(`sending to ${job.data.to}`); // job.log()
    return `${job.name} sent to ${job.data.to}`;
  },
  { ...options, concurrency: 5 },
);

worker.on("completed", (_job, result) => console.log(result));
// BullMQ's final "failed" is "dead" here; "failed"
// means another try is due.
worker.on("dead", (job) => console.log(`Gave up: ${job.id}`));
worker.on("drained", () => void worker.close());
process.on("SIGTERM", () => void worker.close());

await worker.run();
await emails.close();
