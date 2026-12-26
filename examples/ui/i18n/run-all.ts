#!/usr/bin/env bun
/**
 * Runs every language example of the UIs, one at a time, and reports which
 * passed.
 *
 * ```bash
 * bun run-all.ts                    # every example, longest first
 * bun run-all.ts 01                 # only folders starting 01
 * bun run-all.ts --jobs 4           # 4 at a time (EXAMPLE_JOBS=4 is the same)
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
 * One example at a time: these examples each drive a headless Chrome and a
 * server of their own, and have always run one after another.
 */
const DEFAULT_JOBS = 1;

/**
 * Examples that get the machine to themselves, after the pool: none here has
 * needed it yet. An example that asserts on a duration, and flakes under load
 * but passes alone, belongs on this list.
 */
const RUN_ALONE: string[] = [];

process.exit(
  await runExamples(
    {
      root: import.meta.dir,
      defaultJobs: DEFAULT_JOBS,
      runAlone: RUN_ALONE,
      // Files run *by* examples, not on their own.
      exclude: [/\/(?:helpers|fixtures|browser)\//],
      timeoutMs: 300_000,
    },
    process.argv.slice(2),
  ),
);
