#!/usr/bin/env bun
/**
 * The order-leak check for @bunnery/jobs: the test files split into serial shards,
 * run side by side.
 *
 * `bun run test` runs `bun test --parallel`, and `--parallel` implies
 * `--isolate`: every file gets a fresh global object and module registry. That
 * is what makes the parallel run fast and repeatable, and it is also a blind
 * spot — a file that leaks state (a module singleton, a global, a timer, a
 * subscription) into the next one can never be caught by it, because there is
 * no next one in the same global. The check for that is a serial run,
 * `bun test --randomize --seed=N`, where files share one process. For @bunnery/jobs
 * that run is long, so this script deals the files into `--shards` groups
 * (4 by default) and runs each group as one serial
 * `bun test --randomize --seed=N ./file ...` process, all groups at once.
 *
 * A shard still sees only the leaks between files that share it. Which files
 * share a shard is decided by a shuffle seeded with the same `--seed`, so a
 * different seed pairs different files: run it with a few seeds over time and
 * every pair gets its turn. Order matters too: `--randomize` shuffles the
 * files within a shard, and a leak shows only when the leaking file runs
 * before the file it breaks. So with 4 shards one seed catches a given leak
 * between two light files about one time in six (they share a shard 0.32 of
 * the time over 1000 seeds; in that order 1/2), between a heavy and a light
 * file about one in twelve (0.17), where a single serial run catches it one
 * time in two. Measured with a
 * planted leak among 8 files: 4 shards put the pair together for 3 of 12
 * seeds and caught it on 1; the two files alone, serially, failed 4 of 8.
 *
 * The database URLs (`BUN_JOBS_TEST_*_URL`) are removed from every shard's
 * environment unless `--with-databases` is given, so the database suites skip
 * visibly and the run needs no shared server — an ordinary heavy-run slot
 * rather than the whole machine. The serial run with all five URLs is a
 * separate, exclusive check, made once per merge window (`CLAUDE.md`).
 *
 * ```bash
 * bun scripts/test-seeded.ts                   # a fresh seed, printed first
 * bun scripts/test-seeded.ts --seed 7          # reproduce a run
 * bun scripts/test-seeded.ts --shards 1        # the plain serial run
 * bun scripts/test-seeded.ts --with-databases  # keep BUN_JOBS_TEST_*_URL
 * bun scripts/test-seeded.ts --update-timings  # also rewrite bun-timings.seeded.json
 * ```
 *
 * Shards are balanced by per-file durations from `bun-timings.seeded.json`
 * (`--timings` names another file), measured by this script serially and
 * without the database URLs — `bun-timings.json` is measured in parallel with
 * them, and predicts a serial shard poorly. The few heavy files go first,
 * each on a shard the seed picks among those it still fits on, and the rest
 * follow in shuffled order to whichever shard has the least time so far (see
 * {@link partitionFiles}).
 * `--update-timings` rewrites the file from a passing run; refresh it when
 * files are added or slowed. Without a timings file the files are dealt
 * round-robin. Measured with seeds 1–3: round-robin left the shortest shard
 * 3–5 minutes behind the longest (6m11s–6m57s overall); balanced, the
 * shards ended within a minute of each other (5m10s–6m20s overall, on a
 * busier machine).
 *
 * The runner is the repository's `scripts/seeded-shards.ts`, shared with
 * @bunnery/ui's `test:seeded`: the type check first (a bare `bun --check`,
 * under a second), a process group per shard (stop it with SIGTERM, never
 * `kill -9`), the logs under `~/.cache/bunnery/test-seeded/jobs-*`, and the
 * summary with each shard's counts, wall time and serial command. This file
 * holds what is @bunnery/jobs' own: the database URLs, and its 4 shards.
 */
import { resolve } from "node:path";
import process from "node:process";
import type { SeededSuite } from "../../../scripts/seeded-shards";
import { runSeeded, withoutMatching } from "../../../scripts/seeded-shards";

export {
  DEFAULT_TIMINGS,
  discoverTestFiles,
  failedTests,
  HEAVY_SHARE,
  MAX_SEED,
  mulberry32,
  parseCounts,
  partitionFiles,
  readTimings,
  seededShuffle,
  shardArgs,
  TEST_FILE_PATTERN,
} from "../../../scripts/seeded-shards";
export type { TestCounts } from "../../../scripts/seeded-shards";

/** How many shards run when `--shards` is not given. */
export const DEFAULT_SHARDS = 4;

/** The environment variables that point the suites at a database server. */
export const DATABASE_URL_PATTERN = /^BUN_JOBS_TEST_\w+_URL$/;

/**
 * The five database URLs the suites read today, named in a reproduce command
 * whether or not they were set here: the shell it is pasted into may set them.
 */
const DATABASE_URL_NAMES = [
  "REDIS",
  "POSTGRES",
  "MARIADB",
  "MYSQL",
  "MONGODB",
].map((name) => `BUN_JOBS_TEST_${name}_URL`);

/** A copy of `env` without the database URLs ({@link DATABASE_URL_PATTERN}). */
export function withoutDatabaseUrls(
  env: Record<string, string | undefined>,
): Record<string, string> {
  return withoutMatching(env, DATABASE_URL_PATTERN);
}

/** @bunnery/jobs' seeded run. */
export const JOBS_SUITE: SeededSuite = {
  root: resolve(import.meta.dir, ".."),
  packageDir: "packages/jobs",
  defaultShards: DEFAULT_SHARDS,
  checkProjects: ["."],
  stripped: {
    pattern: DATABASE_URL_PATTERN,
    names: DATABASE_URL_NAMES,
    flag: "with-databases",
    label: "database URLs",
    effect: "the database suites skip",
  },
  logPrefix: "jobs",
};

if (import.meta.main)
  process.exit(await runSeeded(JOBS_SUITE, process.argv.slice(2)));
