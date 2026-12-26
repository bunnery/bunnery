import process from "node:process";
import { BunQueueWorker, UnrecoverableJobError } from "@bunnery/jobs";
import { emails, options } from "./jobs";
import type { Email } from "./mailer";
import { BadAddressError, sendMail } from "./mailer";

// The mail service takes 10 messages a second.
await emails.setLimits({ rate: { max: 10, duration: "1 second" } });

const worker = new BunQueueWorker<Email>(
  "emails",
  async (job) => {
    try {
      await sendMail(job.data);
    } catch (error) {
      if (error instanceof BadAddressError) {
        // Trying again cannot help.
        throw new UnrecoverableJobError(error.message);
      }
      throw error; // tried again later
    }
  },
  { ...options, concurrency: 1 }, // one at a time, for this demo
);

let settled = 0;
function done() {
  if (++settled === 3) void worker.close(); // this demo only
}
worker.on("completed", (job) => {
  console.log(`Sent "${job.data.subject}" to ${job.data.to}`);
  done();
});
worker.on("failed", (job, error) => {
  console.log(`Try ${job.attemptsMade} for ${job.data.to}: ${error.message}`);
});
worker.on("dead", (job) => {
  console.log(`Gave up on ${job.data.to}`);
  done();
});

process.on("SIGTERM", () => void worker.close());
await worker.run();
await emails.close();
