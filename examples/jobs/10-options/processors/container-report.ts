/**
 * A processor that reports what its container lets it do: who it runs as,
 * which environment it sees, whether it can write the root filesystem or
 * `/tmp`, and whether it can reach the network. It also writes a line to
 * stdout and one through `job.log`, both of which become job log lines.
 *
 * Run by `container-target.ts` inside a container. Not meant to be run on its
 * own.
 */
import { writeFileSync } from "node:fs";
import process from "node:process";
import { defineProcessor } from "@bunnery/jobs";

/** What a container report job carries. */
export interface ContainerReportData {
  /** Echoed back, so the example can see the data crossed into the container. */
  label: string;
}

/** What a container report job returns. */
export interface ContainerReport {
  /** The data, exactly as the processor received it. */
  label: string;
  /** The uid it ran as. */
  uid: number | null;
  /** The gid it ran as. */
  gid: number | null;
  /** `BUN_JOBS_MODE`: `"container"` inside a container target's attempt. */
  mode: string | null;
  /** `TOUR_GREETING`, which the target's `env` sets. */
  greeting: string | null;
  /** `TOUR_HOST_SECRET`, which the worker's own environment holds. */
  hostSecret: string | null;
  /** What writing a file at `/` did: `"ok"` or the error's code. */
  writeRoot: string;
  /** What writing a file in `/tmp` did: `"ok"` or the error's code. */
  writeTmp: string;
  /** What a request to a public address did: `"reached"` or the error's code. */
  network: string;
}

/** What one attempt at a write did: `"ok"`, or the error's code. */
function attempt(write: () => void): string {
  try {
    write();
    return "ok";
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
}

export default defineProcessor<ContainerReportData, ContainerReport>(
  async (job) => {
    // Plain stdout: the container's output that is not the channel becomes
    // job log lines.
    console.log(`stdout from the container: ${job.data.label}`);
    await job.log("a line through the channel");

    let network = "reached";
    try {
      await fetch("http://1.1.1.1/", { signal: AbortSignal.timeout(2_000) });
    } catch (error) {
      network =
        (error as { code?: string; name?: string }).code ??
        (error as Error).name;
    }

    return {
      label: job.data.label,
      uid: process.getuid?.() ?? null,
      gid: process.getgid?.() ?? null,
      mode: process.env.BUN_JOBS_MODE ?? null,
      greeting: process.env.TOUR_GREETING ?? null,
      hostSecret: process.env.TOUR_HOST_SECRET ?? null,
      writeRoot: attempt(() => {
        writeFileSync("/tour-probe", "x");
      }),
      writeTmp: attempt(() => {
        writeFileSync("/tmp/tour-probe", "x");
      }),
      network,
    };
  },
);
