import { z } from "zod";

const base = "http://localhost:3000";

const Health = z.object({
  details: z.object({
    jobs: z.object({ status: z.string(), message: z.string().optional() }),
  }),
});

async function health() {
  const answer = await fetch(`${base}/health`);
  const body = Health.parse(await answer.json());
  const { status, message } = body.details.jobs;
  return `${answer.status} ${status}${message ? ` (${message})` : ""}`;
}

console.log("idle:    ", await health());
await fetch(`${base}/signups`, { method: "POST" });
console.log("backlog: ", await health());

// Eight emails of 200 ms each: ask again until the queue drains.
let now = await health();
for (let i = 0; i < 40 && !now.startsWith("200"); i++) {
  await Bun.sleep(250);
  now = await health();
}
console.log("drained: ", now);
