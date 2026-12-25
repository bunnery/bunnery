import type { ProcessorContext } from "../../../lib/queue/types";
import type { IsolatedJob } from "../../../lib/runner/executors/executor";
import process from "node:process";
import { UnrecoverableJobError } from "../../../lib/shared/errors";

/**
 * The processor file a remote executor's target runs in these tests, one
 * fresh run per attempt: a dispatcher by job name, written out by hand (not
 * `defineProcessors`) so it imports only the error types and loads in a
 * child, a `Worker` or a container alike.
 */
export default async (job: IsolatedJob, ctx: ProcessorContext) => {
  switch (job.name) {
    case "echo": {
      // eslint-disable-next-line no-console -- a container's stdout is the job's log
      console.log("stdout from the target");
      await job.log(`echo ${JSON.stringify(job.data)}`);
      await job.updateProgress(50);
      const lockHeld = await job.extendLock(1000);
      await ctx.heartbeat();
      return {
        data: job.data,
        queue: job.queue,
        attemptsMade: job.attemptsMade,
        maxAttempts: job.maxAttempts,
        parent: job.parent,
        workerId: ctx.workerId,
        attempt: ctx.attempt,
        mode: process.env.BUN_JOBS_MODE ?? null,
        pid: process.pid,
        lockHeld,
      };
    }
    case "fatal":
      throw new UnrecoverableJobError("never going to work");
    case "boom": {
      const error = new Error("upstream returned 503") as Error & {
        code: string;
      };
      error.code = "UPSTREAM_UNAVAILABLE";
      throw error;
    }
    case "children":
      return await job.getChildrenValues();
    case "hang":
      // Waits for its signal: the stop the executor's cancel or timeout sends.
      await new Promise<void>((resolve) => {
        ctx.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return "stopped";
    case "stubborn":
      // Ignores its signal: only a kill ends it.
      await new Promise(() => {});
      return "never";
    default:
      throw new UnrecoverableJobError(`no processor for "${job.name}"`);
  }
};
