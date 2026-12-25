#!/usr/bin/env bun
/**
 * Runs every example — a few at a time — and reports which passed.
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
import { runExamples } from "../../scripts/examples-runner";

/**
 * How many examples run at once when neither `--jobs` nor `EXAMPLE_JOBS` says
 * otherwise. Four keeps the machine busy without starving the examples that
 * measure time; more than that is where they start failing.
 */
const DEFAULT_JOBS = 4;

/**
 * Examples that get the machine to themselves, run one after another once the
 * pool has drained.
 *
 * Some examples measure timing — poll cadences, lock expiry, process startup —
 * rather than only behaviour, so a starved one reads as broken.
 * `06-tiers/two-processes.ts` asserts on the time an invalidation takes to
 * reach another process, within a generous bound; an example that flakes
 * under the pool and passes alone belongs on this list too. Keep it short and each entry earned — it is not a
 * place to park a flake whose real cause is a bug.
 */
const RUN_ALONE: string[] = ["06-tiers/two-processes.ts"];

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
