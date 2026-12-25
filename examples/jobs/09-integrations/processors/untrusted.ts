/**
 * The processor file a remote executor's container target runs: one job
 * name, `render`, whose input is a user's template. A hostile template gets
 * to run code, so this one does what such code would — reads the executor's
 * secret, reaches for the network, writes the executor's files — and reports
 * what it got. Imports only Node's built-ins, so a stock `oven/bun` image runs
 * it.
 */
import { writeFileSync } from "node:fs";
import process from "node:process";

/** What one attempt at something the container should refuse did. */
function tried(fn: () => void): string {
  try {
    fn();
    return "allowed";
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
}

/** The job's data: where the executor keeps its own files. */
export interface UntrustedData {
  /** A file of the executor's that the job tries to overwrite. */
  hostFile: string;
}

export default async (job: { name: string; data: UntrustedData }) => {
  if (job.name !== "render") {
    throw new Error(`no processor for "${job.name}"`);
  }
  let network = "reached";
  try {
    await fetch("http://1.1.1.1/", { signal: AbortSignal.timeout(2000) });
  } catch (error) {
    network =
      (error as { code?: string; name?: string }).code ?? (error as Error).name;
  }
  return {
    uid: process.getuid?.() ?? null,
    secret: process.env.BUN_JOBS_SECRET ?? null,
    network,
    overwrite: tried(() => writeFileSync(job.data.hostFile, "pwned")),
  };
};
