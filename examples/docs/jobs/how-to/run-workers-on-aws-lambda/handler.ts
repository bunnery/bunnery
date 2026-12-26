import process from "node:process";
import { BunJobs, runSummoned } from "@bunnery/jobs";

// CloudWatch stamps each line with its time itself.
function logLine(event: { level: string; message: string }) {
  console.log(`${event.level} ${event.message}`);
}

// Built once per Lambda instance, and reused by every
// invocation it serves. The store must outlive it.
const url = process.env.JOBS_URL ?? "redis://localhost:6379";
export const jobs = new BunJobs({
  namespace: "my-app",
  logger: logLine,
  driver: url.startsWith("redis")
    ? { type: "redis", url }
    : { type: "sql", url },
});

async function sendEmail(job: { data: { to: string } }) {
  await Bun.sleep(100); // pretend to call the mail API
  return `sent to ${job.data.to}`;
}

/** What Lambda passes about the invocation. */
interface LambdaContext {
  getRemainingTimeInMillis: () => number;
}

export async function handler(_event: unknown, context: LambdaContext) {
  // The worker lives inside this one invocation.
  const worker = jobs.worker("emails", sendEmail);
  return await runSummoned(worker, {
    mode: "in-invocation",
    deadline: () => Date.now() + context.getRemainingTimeInMillis(),
    idleFor: 1_000, // stop one second after the queue empties
    idleCheckInterval: 250,
  });
}
