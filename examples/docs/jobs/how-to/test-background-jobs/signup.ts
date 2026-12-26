import type { BunQueueWorkerOptions, Job } from "@bunnery/jobs";
import { BunQueue, BunQueueWorker, UnrecoverableJobError } from "@bunnery/jobs";

export interface Welcome {
  email: string;
}

// The job's work, as the app runs it.
export function sendWelcome(job: Job<Welcome, string>) {
  if (!job.data.email.includes("@")) {
    throw new UnrecoverableJobError("not an email address");
  }
  return `welcomed ${job.data.email}`;
}

// Where the jobs are kept, and where the logs go.
export type Store = Pick<
  BunQueueWorkerOptions,
  "namespace" | "driver" | "logger"
>;

// The app passes its real store; a test passes memory.
export function signupQueue(options: Store) {
  const queue = new BunQueue<Welcome, string>("signups", options);
  const worker = new BunQueueWorker<Welcome, string>(
    "signups",
    sendWelcome,
    options,
  );
  return { queue, worker };
}
