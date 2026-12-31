import { BunQueue, BunQueueWorker } from "@bunnery/jobs";

interface Email {
  to: string;
}

// Bee-Queue's Redis settings become a store and a namespace.
// With Redis, as Bee-Queue used:
// driver: { type: "redis", url: process.env.REDIS_URL }
const options = {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;
const emails = new BunQueue<Email>("emails", options);

// Bee-Queue: createJob(data).setId().retries(2).backoff()
const welcome = {
  jobId: "welcome:ada",
  attempts: 3, // retries(2), plus the first try
  backoff: { type: "exponential", delay: 1000 },
  timeout: 10_000,
} as const;
const ada = { to: "ada@example.com" };
await emails.add("welcome", ada, welcome);
// Bee-Queue sets job.id to null; here the stored job comes back.
const again = await emails.add("welcome", ada, welcome);
console.log(`Second add was added: ${again.wasAdded}`);

// Bee-Queue: .delayUntil(Date.now() + 60_000)
await emails.add(
  "digest",
  { to: "team@example.com" },
  { runAt: Date.now() + 60_000 },
);

// Bee-Queue: queue.process(5, async (job) => ...)
const worker = new BunQueueWorker<Email, string>(
  "emails",
  async (job) => {
    await job.updateProgress(50); // Bee-Queue: reportProgress
    return `${job.name} sent to ${job.data.to}`;
  },
  { ...options, concurrency: 5 },
);
worker.on("completed", (_job, result) => console.log(result));
worker.on("dead", (_job, error) => console.log(error.message));
worker.on("drained", () => void worker.close());
await worker.run();

// Bee-Queue: checkHealth()
const counts = await emails.count();
console.log(`Delayed: ${counts.delayed}, done: ${counts.completed}`);
await emails.close();
