/**
 * What the push benchmarks' executor process prints, shared by the process
 * (`fixtures/push-executor.ts`) and the scenarios that read it. Kept apart
 * from the process's entry, which starts serving when it is loaded.
 */

/** The marker ahead of the line saying where the executor listens. */
export const READY_MARKER = "@@executor-ready@@";

/** The marker ahead of the line with the run counts. */
export const RUNS_MARKER = "@@executor-runs@@";

/** What the executor reports when it stops. */
export interface ExecutorRuns {
  /** How many distinct sequence numbers ran. */
  distinct: number;
  /** How many runs repeated a sequence number already seen. */
  duplicates: number;
  /** How many runs carried a sequence number outside the expected range. */
  strays: number;
}
