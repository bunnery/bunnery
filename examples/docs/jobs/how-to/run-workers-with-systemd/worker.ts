import process from "node:process";
import { BunJobs, runSummoned } from "@bunnery/jobs";

// Read once at start, from the unit's Environment= lines.
const url = process.env.JOBS_URL ?? "sqlite:///var/lib/my-app/jobs.db";
const grace = Number(process.env.STOP_GRACE_MS ?? 30_000);

const jobs = new BunJobs({
  namespace: "my-app",
  driver: url.startsWith("redis")
    ? { type: "redis", url }
    : { type: "sql", url },
});

const worker = jobs.worker<{ to: string }>("emails", async (job) => {
  await Bun.sleep(200); // pretend to send it
  console.log(`Sent to ${job.data.to}`);
});

console.log("Worker started");
await runSummoned(worker, {
  mode: "until-stopped", // systemd restarts it if it fails
  grace, // the unit's TimeoutStopSec, in ms
});
