import process from "node:process";
import { BunJobs, runSummoned } from "@bunnery/jobs";

// Read once at start, from the Deployment's env.
const url = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const grace = Number(process.env.STOP_GRACE_MS ?? 30_000);
// A Deployment restarts what exits; a Job started per burst ends.
const keepRunning = process.env.WORKER_MODE === "until-stopped";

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

// What the liveness probe asks: is the worker still claiming?
Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  fetch: () =>
    worker.isRunning
      ? new Response("ok")
      : new Response("stopping", { status: 503 }),
});

console.log("Worker started");
await runSummoned(worker, {
  mode: keepRunning ? "until-stopped" : "exit-on-idle",
  grace, // the pod's terminationGracePeriodSeconds, in ms
});
