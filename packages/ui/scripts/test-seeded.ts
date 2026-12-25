#!/usr/bin/env bun
/**
 * The order-leak check for @bunnery/ui: the test files split into serial
 * shards, run side by side, each one `bun test --randomize --seed=N ./file ...`.
 *
 * `bun run test` runs `bun test --parallel`, which gives every file a fresh
 * global object, so it cannot catch one file leaking into the next. Every
 * UI's DOM tests share one process in a serial run, which is where such a
 * leak shows (a happy-dom left registered, a query client's timers, a
 * listener). One serial run of the whole package took 929–945 s on a
 * 16-core host in December 2026, at about 0.3 cores; 4 shards run the same
 * files side by side in about a quarter of that.
 *
 * A shard sees only the leaks between its own files, so a seed catches a
 * given pair about one time in six where one serial run catches it one time
 * in two: the seed is picked fresh for each run and printed, so the pairs
 * change from run to run, and `--seed N` reproduces one. `__tests__/harness/
 * domLeak.test.ts` is the static guard beside it, which sharding does not
 * weaken.
 *
 * ```bash
 * bun scripts/test-seeded.ts                   # a fresh seed, printed first
 * bun scripts/test-seeded.ts --seed 7          # reproduce a run
 * bun scripts/test-seeded.ts --shards 1        # the plain serial run
 * bun scripts/test-seeded.ts --update-timings  # also rewrite bun-timings.seeded.json
 * ```
 *
 * The runner is the repository's `scripts/seeded-shards.ts`, shared with
 * @bunnery/jobs: the type check first (a bare `bun --check` in each of the
 * package's three projects), a process group per shard (stop it with
 * SIGTERM, never `kill -9`), shards balanced by `bun-timings.seeded.json`,
 * the logs under `~/.cache/bunnery/test-seeded/ui-*`, and the summary with
 * each shard's counts, wall time and serial command. The Chrome files
 * (`__tests__/<ui>/e2e/`) take part like any other: each starts its own
 * headless Chrome, and they already run 16 at a time in `bun run test`.
 */
import { resolve } from "node:path";
import process from "node:process";
import type { SeededSuite } from "../../../scripts/seeded-shards";
import { runSeeded } from "../../../scripts/seeded-shards";

/** @bunnery/ui's seeded run. */
export const UI_SUITE: SeededSuite = {
  root: resolve(import.meta.dir, ".."),
  packageDir: "packages/ui",
  defaultShards: 4,
  // The three projects `bun run check` checks: the server side, the browser
  // side with the DOM tests, and the jobs app's DOM-free package tests.
  checkProjects: [".", "app", "__tests__/jobs/app/pkg"],
  logPrefix: "ui",
};

if (import.meta.main)
  process.exit(await runSeeded(UI_SUITE, process.argv.slice(2)));
