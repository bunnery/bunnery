#!/usr/bin/env bun
/**
 * Runs every example — a couple at a time — and reports which passed.
 *
 * ```bash
 * bun run-all.ts                    # every example, longest first
 * bun run-all.ts 02 07              # only folders starting 02 or 07
 * bun run-all.ts --jobs 8           # 8 at a time (EXAMPLE_JOBS=8 is the same)
 * bun run-all.ts --serial           # one at a time, in folder order
 * bun run-all.ts --phase pooled     # leave out the RUN_ALONE examples
 * bun run-all.ts --phase alone      # only the RUN_ALONE examples
 * bun run-all.ts --update-timings   # record each passing example's time
 * ```
 *
 * The runner is the repository's `scripts/examples-runner.ts`, shared by
 * every examples directory: the pool, the longest examples first by
 * `example-timings.json` beside this file, and the summary line. This file
 * holds what is this directory's own.
 */
import process from "node:process";
import { runExamples } from "../../../scripts/examples-runner";

/**
 * How many examples run at once when neither `--jobs` nor `EXAMPLE_JOBS` says
 * otherwise. Two, not the four the other example packages use: most of these
 * examples drive a headless Chrome of their own, and a browser is heavy enough
 * — a process tree and a few hundred MB each — that four at a time leave them
 * fighting over the machine while they wait on page loads.
 */
const DEFAULT_JOBS = 2;

/**
 * Examples that get the machine to themselves, run one after another once the
 * pool has drained.
 *
 * Some examples measure timing — poll cadences, lock expiry, process startup —
 * rather than only behaviour, so a starved one reads as broken. None here has
 * needed that yet; an example that flakes under the pool and passes alone
 * belongs on this list. Keep it short and each entry earned — it is not a
 * place to park a flake whose real cause is a bug.
 */
const RUN_ALONE: string[] = [];

process.exit(
  await runExamples(
    {
      root: import.meta.dir,
      defaultJobs: DEFAULT_JOBS,
      runAlone: RUN_ALONE,
      // Files run *by* examples, not on their own.
      exclude: [/\/(?:handlers|helpers|fixtures|modules)\//],
      timeoutMs: 300_000,
    },
    process.argv.slice(2),
  ),
);
