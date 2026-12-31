import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// Read once at start: the store and how long Docker waits.
const url = process.env.JOBS_URL ?? "sqlite:///data/jobs.db";
const grace = Number(process.env.STOP_GRACE_MS ?? 10_000);

const jobs = new BunJobs({
  namespace: "my-app",
  driver: url.startsWith("redis")
    ? { type: "redis", url }
    : { type: "sql", url },
});

jobs.define<{ n: number }>("resize", async (job, ctx) => {
  ctx.signal.throwIfAborted();
  await Bun.sleep(200); // pretend to resize
  return job.data.n;
});

await jobs.start({ concurrency: 4 });
console.log("Worker started");

let closing = false;
async function stop(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`${signal}: finishing the jobs in progress`);
  // Leave two seconds of the grace to close the store.
  await jobs.close({ timeout: Math.max(grace - 2_000, 0) });
  console.log("Worker closed");
  process.exit(0);
}
process.on("SIGTERM", (s) => void stop(s));
process.on("SIGINT", (s) => void stop(s));
