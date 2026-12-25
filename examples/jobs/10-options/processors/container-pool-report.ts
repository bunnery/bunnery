import type { JobProcessor } from "@bunnery/jobs";
import { hostname, networkInterfaces } from "node:os";
import process from "node:process";

/** What a job of `container-pool-report.ts` takes. */
export interface ContainerReportData {
  /** A value this job leaves behind, for the next job in the same container to look for. */
  secret: string;
}

/** What it answers: where it ran, and what an earlier job left. */
export interface ContainerReport {
  /** The container's host name, which Docker sets to its id: one per container. */
  host: string;
  /** `BUN_JOBS_RUN_ID`, which the runner sets when the attempt starts. */
  runId: string | null;
  /** What an earlier job left in this thread's globals; `null` when nothing did. */
  leftInGlobals: string | null;
  /** The network interfaces the container has, loopback left out. */
  interfaces: string[];
}

const slot = globalThis as { leftBehind?: string };

/**
 * Reports which container it ran in and what an earlier job left behind,
 * then leaves its own `secret` in a global, for the next job to find (or
 * not). Run by `container-pool.ts`, inside a container; not meant to be run
 * on its own. It imports only types from `@bunnery/jobs`, so a container
 * loads it at once.
 */
const report: JobProcessor<ContainerReportData, ContainerReport> = async (
  job,
) => {
  const found: ContainerReport = {
    host: hostname(),
    runId: process.env.BUN_JOBS_RUN_ID ?? null,
    leftInGlobals: slot.leftBehind ?? null,
    interfaces: Object.keys(networkInterfaces()).filter(
      (name) => name !== "lo",
    ),
  };
  slot.leftBehind = job.data.secret;
  return found;
};

export default report;
