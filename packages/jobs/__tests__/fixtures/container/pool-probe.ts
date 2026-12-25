import type { IsolatedJob } from "../../../lib/runner/executors/executor";
import { hostname } from "node:os";
import process from "node:process";

/** Where a job of this processor leaves its secret, for the next job to look for. */
const slot = globalThis as { __poolSecret?: unknown };

/**
 * A container processor for the pool's tests: reports which container
 * process it ran in (its pid, and its host name, which Docker sets to the
 * container's id), the run id the runner set, and what an
 * earlier job left behind in its globals and its thread's environment —
 * then leaves its own `data.secret` there, for a later job to find. With
 * `data.do` it misbehaves: `"throw"`, `"exit"` (`process.exit(3)`) or
 * `"hang"` (waits for its signal for ever).
 */
export default async (job: IsolatedJob) => {
  const data = job.data as { secret?: string; do?: string };
  const found = {
    pid: process.pid,
    host: hostname(),
    runId: process.env.BUN_JOBS_RUN_ID ?? null,
    global: slot.__poolSecret ?? null,
    env: process.env.POOL_SECRET ?? null,
  };
  slot.__poolSecret = data.secret;
  process.env.POOL_SECRET = data.secret;
  if (data.do === "throw") {
    throw new Error(`failed on purpose: ${JSON.stringify(found)}`);
  }
  if (data.do === "exit") {
    process.exit(3);
  }
  if (data.do === "hang") {
    await new Promise(() => {});
  }
  return found;
};
