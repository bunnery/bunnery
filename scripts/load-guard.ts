/**
 * The load guard for every timings refresh: a timings file measured on a
 * busy machine records the machine, not the tests, and mis-balances every
 * later run that reads it. So each writer (`test:timings`, `test:seeded
 * --update-timings`, `run-all.ts --update-timings`):
 *
 * 1. waits, before it measures anything, for the 1-minute load to fall to the
 *    core count (up to 15 minutes; the load of a job that just ended takes a
 *    minute or two to decay out of the average), and measures nothing if it
 *    does not;
 * 2. reads the load again when the run ends, and takes off the run's own
 *    share: its average cores (its processes' CPU time over its wall time),
 *    since the run's own processes count in the load it is judged by (a
 *    package's 16-worker suite measured 1.6 to 7.7 cores of its own);
 * 3. prints both readings, and writes nothing when the rest was over the core
 *    count, exiting {@link LOAD_REFUSED}.
 */
import { availableParallelism, loadavg } from "node:os";

/**
 * The exit status of a refresh that would not measure or would not write,
 * the load being over the core count: 75, `EX_TEMPFAIL`, "try again later",
 * as the heavy-run wrapper exits when it gives up waiting.
 */
export const LOAD_REFUSED = 75;

/** Where a writer reads the load and the cores from; the tests pass their own. */
export interface LoadSource {
  /** The 1-minute load average now. */
  load: () => number;
  /** The machine's cores. */
  cores: number;
  /** How long to wait for a quiet machine before measuring, in ms (default 15 minutes). */
  waitMs?: number;
  /** How often to look while waiting, in ms (default 15 s). */
  pollMs?: number;
}

/** The machine's own load and cores. */
export const MACHINE: LoadSource = {
  load: () => loadavg()[0] ?? 0,
  cores: availableParallelism(),
};

/** A refresh's readings and whether they allow a write. */
export interface LoadVerdict {
  /** The 1-minute load when the measurement started. */
  start: number;
  /** The 1-minute load when it ended. */
  end: number;
  /** The run's own average cores, taken off the end reading. */
  own: number;
  /** The core count it is held to. */
  cores: number;
  /** Whether the start, and the end less the run's own share, were at or under the core count. */
  ok: boolean;
  /** One line saying what was measured and what that means for the write. */
  message: string;
}

const RERUN =
  "Timings measured over the core count record the machine's load, not the tests; run it again on a quieter machine, through the heavy-run wrapper with HEAVY_EXCLUSIVE=1";

/**
 * Judges a refresh's readings: it may write only when the load at the start,
 * and the load at the end less the run's own cores, were at or under the
 * core count.
 */
export function loadVerdict(
  what: string,
  start: number,
  end: number,
  cores: number,
  own = 0,
): LoadVerdict {
  const ok = start <= cores && end - own <= cores;
  const mine = own > 0 ? ` (${own.toFixed(1)} of it this run's own)` : "";
  const readings = `the 1-minute load was ${start.toFixed(1)} at the start and ${end.toFixed(1)} at the end${mine}, on ${cores} cores`;
  return {
    start,
    end,
    own,
    cores,
    ok,
    message: ok
      ? `${what}: ${readings}`
      : `${what} not written: ${readings}. ${RERUN}`,
  };
}

/** What {@link waitForQuiet} found: the load to measure from, or why not to. */
export type QuietStart =
  { ok: true; start: number } | { ok: false; message: string };

/**
 * Waits for the 1-minute load to fall to the core count, looking every
 * `pollMs` for up to `waitMs`, and saying once that it waits. Resolves the
 * load to start from, or the refusal to print when it stayed over.
 */
export async function waitForQuiet(
  what: string,
  source: LoadSource = MACHINE,
  print: (line: string) => void = (line) => console.log(line),
): Promise<QuietStart> {
  const waitMs = source.waitMs ?? 15 * 60_000;
  const pollMs = source.pollMs ?? 15_000;
  const deadline = Date.now() + waitMs;
  let said = false;
  for (;;) {
    const load = source.load();
    if (load <= source.cores) return { ok: true, start: load };
    if (Date.now() >= deadline)
      return {
        ok: false,
        message: `${what} not measured: the 1-minute load stayed over the ${source.cores} cores for ${Math.round(waitMs / 60_000)} min (${load.toFixed(1)} now). ${RERUN}`,
      };
    if (!said) {
      print(
        `${what}: waiting for the 1-minute load (${load.toFixed(1)}) to fall to the ${source.cores} cores before measuring`,
      );
      said = true;
    }
    await Bun.sleep(pollMs);
  }
}

/** CPU time a process reported, in seconds; a process with no report counts nothing. */
export function cpuSeconds(
  usage: { cpuTime: { total: number | bigint } } | undefined,
): number {
  return usage ? Number(usage.cpuTime.total) / 1e6 : 0;
}
