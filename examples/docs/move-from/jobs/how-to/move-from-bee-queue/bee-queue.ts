import BeeQueue from "bee-queue";

interface Email {
  to: string;
}

// The app before the move: Bee-Queue on Redis.
const emails = new BeeQueue<Email>("emails", {
  redis: { host: "127.0.0.1", port: 6379 },
  activateDelayedJobs: true, // or delays and retries wait forever
  removeOnSuccess: true,
});

await emails
  .createJob({ to: "ada@example.com" })
  .setId("welcome:ada")
  .retries(2)
  .backoff("exponential", 1000)
  .timeout(10_000)
  .save();

await emails
  .createJob({ to: "team@example.com" })
  .delayUntil(Date.now() + 60_000)
  .save();

emails.process(5, async (job) => {
  job.reportProgress(50);
  return `sent to ${job.data.to}`;
});

emails.on("succeeded", (_job, result) => console.log(result));
emails.on("failed", (_job, error) => console.log(error.message));
