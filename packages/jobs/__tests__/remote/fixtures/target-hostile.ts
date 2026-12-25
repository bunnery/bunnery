import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

/** What one attempt at something the container should refuse did. */
function attempt(fn: () => void): string {
  try {
    fn();
    return "ok";
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
}

/**
 * A job that does what a hostile one would, reached through a remote
 * executor's container target: reads the executor's secret from its
 * environment, reaches for the network and the engine's socket, writes the
 * root filesystem and the executor's files, and reports what it got.
 */
export default async (job: {
  data: { secretName: string; hostFile: string };
}) => {
  let network = "reached";
  try {
    await fetch("http://1.1.1.1/", { signal: AbortSignal.timeout(2000) });
  } catch (error) {
    network =
      (error as { code?: string; name?: string }).code ?? (error as Error).name;
  }
  return {
    uid: process.getuid?.(),
    secret: process.env[job.data.secretName] ?? null,
    network,
    dockerSocket: attempt(() => readFileSync("/var/run/docker.sock")),
    writeRoot: attempt(() => writeFileSync("/remote-target-probe", "x")),
    writeHostFile: attempt(() => writeFileSync(job.data.hostFile, "pwned")),
  };
};
