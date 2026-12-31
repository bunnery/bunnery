import process from "node:process";
import { defineProcessor } from "../../lib/queue/types";

/**
 * The processor the `target-local` benchmark runs on each local target: the
 * same trivial job the push executor runs, as a file, so a `"worker-thread"`
 * or `"child-process"` target can load it.
 *
 * It answers with its sequence number and the target it ran on, read from
 * `BUN_JOBS_MODE` (unset in-process), so the benchmark can check each attempt
 * really ran where the worker was told to run it.
 *
 * It imports `defineProcessor` from `lib/queue/types`, not the package root:
 * a thread or a child loads this file afresh for every attempt, and the root
 * would add its import time to every one.
 */
export default defineProcessor<{ seq: number }, { seq: number; mode: string }>(
  (job) => ({
    seq: job.data.seq,
    mode: process.env.BUN_JOBS_MODE ?? "in-process",
  }),
);
