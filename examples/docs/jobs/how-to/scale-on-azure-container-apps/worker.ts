import process from "node:process";
import { BunJobs, runSummoned } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: {
    type: "sql",
    url: process.env.JOBS_URL ?? "sqlite://jobs.db",
  },
});

const worker = jobs.worker<{ to: string }>("emails", async (job) => {
  await Bun.sleep(100); // pretend to send it
  console.log(`Sent to ${job.data.to}`);
});

// An event job's replica: work until the queue has been
// empty for idleFor, then exit 0, which ACA reads as done.
const idleFor = Number(process.env.IDLE_FOR_MS ?? 30_000);
await runSummoned(worker, {
  idleFor,
  idleCheckInterval: Math.min(5_000, idleFor),
  grace: Number(process.env.STOP_GRACE_MS ?? 10_000),
  // Quiet here; in production leave it out, and each
  // decision (idle, a signal, the deadline) is logged.
  logger: () => {},
  beforeExit: (exit) => {
    console.log(`Exiting: ${exit.reason}, ${exit.completed} sent`);
  },
});
