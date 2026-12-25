/**
 * A hostile job that burns CPU for 1.5 s of wall time and reports the share
 * of a CPU it got, from its cgroup's own accounting, beside the cgroup's
 * `cpu.max`. Run only inside a container.
 */
import { readFileSync } from "node:fs";

/** Reads a cgroup file, or `null` when it is not there. */
function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

/** The cgroup's CPU time so far, in microseconds. */
function usage(): number {
  return Number(
    /usage_usec (\d+)/.exec(read("/sys/fs/cgroup/cpu.stat") ?? "")?.[1] ??
      Number.NaN,
  );
}

export default async () => {
  const before = usage();
  const start = performance.now();
  let spins = 0;
  while (performance.now() - start < 1500) {
    spins++;
  }
  const wall = (performance.now() - start) * 1000;
  return {
    cpuMax: read("/sys/fs/cgroup/cpu.max"),
    share: (usage() - before) / wall,
    spins,
  };
};
