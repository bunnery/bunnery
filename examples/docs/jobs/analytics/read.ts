import { z } from "zod";

// What the analytics route answers, the parts read here.
const Series = z.object({
  buckets: z.array(z.object({ completed: z.number() })),
  totals: z.object({ completed: z.number(), failed: z.number() }),
});

// The last minute of the "jobs" queue, one bucket per second.
const now = Date.now();
const query = new URLSearchParams({
  from: String(now - 60_000),
  to: String(now),
  resolution: "1",
});
const url = `http://localhost:3000/admin/jobs/queues/jobs/analytics/jobs?${query}`;
const answer = await fetch(url, {
  headers: { authorization: "Bearer let-me-in" },
});
const series = Series.parse(await answer.json());

console.log(`Completed: ${series.totals.completed}`);
console.log(`Failed attempts: ${series.totals.failed}`);

// Each bucket is one second: draw these as a chart.
const busy = series.buckets.filter((b) => b.completed > 0);
console.log(`Seconds with work done: ${busy.length > 0}`);
