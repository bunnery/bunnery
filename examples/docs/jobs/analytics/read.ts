import type { JobsBucketDto } from "@bunnery/jobs/api/contract";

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
const series = (await answer.json()) as {
  buckets: JobsBucketDto[];
  totals: { completed: number; failed: number };
};

console.log(`Completed: ${series.totals.completed}`);
console.log(`Failed attempts: ${series.totals.failed}`);

// Each bucket is one second: draw these as a chart.
const busy = series.buckets.filter((b) => b.completed > 0);
console.log(`Seconds with work done: ${busy.length > 0}`);
