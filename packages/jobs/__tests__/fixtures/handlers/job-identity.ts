import { defineProcessor } from "../../../lib/queue/types";
import { readJsonClone } from "../../../lib/remote/json";

/**
 * Reports the job's read-only members as the processor sees them, through
 * `updateProgress`, so a test can hold them against the worker's own `Job`
 * for the same attempt. Errors are reduced to their messages to cross the
 * boundary as JSON.
 */
export default defineProcessor(async (job) => {
  await job.updateProgress({
    id: job.id,
    name: job.name,
    data: readJsonClone(job.data) ?? null,
    opts: readJsonClone(job.opts) ?? null,
    state: job.state,
    priority: job.priority,
    runAt: job.runAt,
    createdAt: job.createdAt,
    processedOn: job.processedOn,
    finishedOn: job.finishedOn,
    expiresAt: job.expiresAt,
    attemptsMade: job.attemptsMade,
    maxAttempts: job.maxAttempts,
    stalledCount: job.stalledCount,
    progress: job.progress,
    returnValue: readJsonClone(job.returnValue) ?? null,
    failedReason: job.failedReason?.message ?? null,
    stacktrace: job.stacktrace.map((error) => error.message),
    workerId: job.workerId,
    repeatKey: job.repeatKey,
    wasAdded: job.wasAdded,
    queue: { ...job.queue },
    isRepeat: job.isRepeat,
    lockToken: job.lockToken,
    parent: readJsonClone(job.parent) ?? null,
  });
  return null;
});
