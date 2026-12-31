import { Queue, UnrecoverableError, Worker } from "bullmq";

interface Email {
  to: string;
}

// The app before the move: BullMQ on Redis.
const connection = { host: "127.0.0.1", port: 6379 };
const emails = new Queue<Email>("emails", { connection });

await emails.add(
  "welcome",
  { to: "ada@example.com" },
  {
    jobId: "welcome:ada",
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: { count: 1000 },
  },
);

await emails.upsertJobScheduler(
  "daily-digest",
  { pattern: "0 8 * * *", tz: "Europe/London" },
  { name: "digest", data: { to: "team@example.com" } },
);

const worker = new Worker<Email, string>(
  "emails",
  async (job) => {
    if (!job.data.to.includes("@")) {
      throw new UnrecoverableError("not an address");
    }
    await job.log(`sending to ${job.data.to}`);
    return `${job.name} sent to ${job.data.to}`;
  },
  {
    connection,
    concurrency: 5,
    limiter: { max: 10, duration: 1000 },
  },
);

worker.on("completed", (_job, result) => console.log(result));
worker.on("failed", (job) => console.log(`Gave up: ${job?.id}`));
