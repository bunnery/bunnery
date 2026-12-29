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
 * EXAMPLE_DRIVER=sqlite bun run-all.ts  # every example on SQLite
 * ```
 *
 * The runner is the repository's `scripts/examples-runner.ts`, shared by
 * every examples directory: the pool, the longest examples first by
 * `example-timings.json` beside this file, and the summary line. This file
 * holds what is this directory's own.
 *
 * One backend at a time. Running several *drivers* at once is flaky: the
 * timing-sensitive examples in `RUN_ALONE` fail under that much load, so the
 * parallelism stops at this pool, inside a single run.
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
 * Every entry *asserts* on a duration — a sweep that must fire inside its
 * interval, a lock that must still be held, a wake that must arrive inside a
 * second — so a starved one reads as broken although the behaviour is right.
 * That is the bar: merely being slow is not enough, and an example whose only
 * deadline is a generous `waitFor` belongs in the pool. Keep the list short and
 * each entry earned — it is not a place to park a flake whose real cause is a
 * bug.
 *
 * `driver-options` earns its place in the Redis section, which bounds a
 * blocking wait from both sides (a 0.2s `maxBlockSeconds` must return inside
 * 3s, the default between 4s and 9.5s) and requires the wake an abandoned wait
 * swallowed to reach the next waiter in under a second. Those checks run only
 * with `EXAMPLE_REDIS_URL` set, so a run without one never exercises the reason
 * it is listed.
 */
const RUN_ALONE = [
  "10-options/driver-options.ts",
  "10-options/notifier.ts",
  "10-options/cross-process-control.ts",
  "10-options/worker-targets.ts",
  "10-options/worker-options.ts",
  "11-management-api/live-events-delivery.ts",
  // The buffering probe reads frames sent 100 ms apart arriving together as a
  // buffering proxy: starved of CPU, a live path can look like one.
  "09-integrations/remote-streaming.ts",
  // A canary over half its 1 s timeout reads slow, one over it opens the
  // breaker, and a 450 ms delay must land between the two.
  "09-integrations/remote-health.ts",
  // A session silent for 2 s is dropped while its heartbeats come each second.
  "09-integrations/remote-worker-session.ts",
  // A frozen executor's attempt must be known lost within 3 s of the freeze,
  // and a 500 ms pause must stay under the 2 s liveness timeout.
  "06-failures/http-stream-frozen.ts",
];

process.exit(
  await runExamples(
    {
      root: import.meta.dir,
      defaultJobs: DEFAULT_JOBS,
      runAlone: RUN_ALONE,
      // Files run *by* examples, not on their own.
      exclude: [
        /\/(?:handlers|helpers|processors)\//,
        /\/cross-process\/(?!main\.ts$)/,
      ],
      timeoutMs: 600_000,
      summarySuffix: ` (EXAMPLE_DRIVER=${process.env.EXAMPLE_DRIVER ?? "memory"})`,
    },
    process.argv.slice(2),
  ),
);
