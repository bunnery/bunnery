import { BunQueue } from "@bunnery/jobs";

// The control plane's queue, read from its database.
const queue = new BunQueue("alerts", {
  namespace: "security",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

// Waits while the worker has a job in hand.
async function settled() {
  for (;;) {
    const counts = await queue.count();
    if (counts.waiting + counts.active === 0) return;
    await Bun.sleep(100);
  }
}
await settled();

// `failed` is a try that failed, with another to come.
for (const job of await queue.list("failed")) {
  const tries = `${job.attemptsMade} of ${job.maxAttempts}`;
  console.log(`Waiting: try ${tries} failed`);
  if (Bun.argv[2] !== "--now") continue;
  // `bun status.ts --now` tries it again at once, and
  // waits for the worker to finish.
  await queue.promote(job.id);
  await settled();
}
for (const job of await queue.list("completed")) {
  console.log(`Delivered on try ${job.attemptsMade}`);
}
await queue.close();
