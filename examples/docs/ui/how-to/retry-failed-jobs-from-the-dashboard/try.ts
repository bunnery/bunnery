import { z } from "zod";

const api = "http://localhost:3000/admin/jobs-api";
const DeadJobs = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      attemptsMade: z.number(),
      failedReason: z.object({ message: z.string() }).nullable(),
    }),
  ),
});
const Counts = z.object({
  counts: z.object({ completed: z.number(), dead: z.number() }),
});

async function counts() {
  const answer = await fetch(`${api}/queues/jobs`);
  return Counts.parse(await answer.json()).counts;
}

// The two jobs fail twice each, a moment after the start.
while ((await counts()).dead < 2) await Bun.sleep(100);

// What the Dead tab lists: each job that used every attempt.
const list = await fetch(`${api}/queues/jobs/jobs?state=dead`);
const dead = DeadJobs.parse(await list.json()).items;
for (const job of dead) {
  const why = job.failedReason?.message ?? "no reason kept";
  console.log(`Dead after ${job.attemptsMade} tries: ${why}`);
}

// Fix the cause, then press Retry on each, as the screen does.
await fetch("http://localhost:3000/mail-server/up", { method: "POST" });
for (const job of dead) {
  await fetch(`${api}/queues/jobs/jobs/${job.id}/retry`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}
while ((await counts()).completed < 2) await Bun.sleep(100);
const after = await counts();
console.log(`After: ${after.dead} dead, ${after.completed} completed`);
