import type { JobRecord, ResolvedJobOptions } from "../lib/index";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newId } from "../lib/index";

/**
 * Shared test helpers.
 *
 * Two rules every suite here follows, because breaking either makes
 * `bun test` hang or fail intermittently:
 *
 * - a unique namespace per suite, so suites sharing a live backend (Redis,
 *   Postgres) cannot see each other's keys;
 * - cleanup registered for every runner, worker, child and temp directory.
 */

/**
 * A year always ahead of today, for the calendar dates a test names in a
 * phrase ("2nd december <year>"): a literal year passes and the test starts
 * failing on that day (bunnery/bunnery#969). Read once, when the suite
 * loads.
 */
export const FUTURE_YEAR = new Date().getFullYear() + 1;

/**
 * The default limit of a file whose tests talk to a database server, start
 * processes or build bundles: 30 s, where bun:test's own is 5 s. Such a test
 * takes a fraction of a second on an idle machine, and its time is round
 * trips and process starts, which stretch with the host's load rather than
 * with the test's work. With 16 busy threads beside a 16-worker run (load 60
 * to 86 on 16 cores), one round trip to Postgres or MySQL took up to 5 s, and
 * tests of 0.1 s took 5 to 8 s (measured 2026-12-18). A test with a deadline
 * of its own keeps it; this is only the default.
 */
export const UNDER_LOAD_TIMEOUT = 30_000;

/** A namespace no other suite will use. */
export function testNamespace(prefix = "t"): string {
  return `${prefix}-${newId()}`;
}

/** Creates a temp directory and returns it with its cleanup function. */
export async function makeTmpDir(
  prefix = "bun-jobs",
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), `${prefix}-`));
  return {
    path,
    cleanup: () => rm(path, { recursive: true, force: true }),
  };
}

/** Job options with every default filled in, for building records directly. */
export function jobOptions(
  overrides: Partial<ResolvedJobOptions> = {},
): ResolvedJobOptions {
  return {
    priority: 0,
    attempts: 1,
    backoff: 0,
    timeout: 0,
    removeOnComplete: false,
    removeOnFail: false,
    keepStacktraces: 5,
    ...overrides,
  };
}

/**
 * A job record with sensible defaults, for driver tests that work at the
 * storage layer rather than through `BunQueue`.
 */
export function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  const now = overrides.createdAt ?? Date.now();

  return {
    id: overrides.id ?? newId(),
    name: "test",
    data: { hello: "world" },
    opts: jobOptions(overrides.opts),
    state: "waiting",
    priority: 0,
    runAt: now,
    createdAt: now,
    processedOn: null,
    finishedOn: null,
    expiresAt: null,
    attemptsMade: 0,
    maxAttempts: 1,
    stalledCount: 0,
    progress: null,
    returnValue: null,
    failedReason: null,
    stacktrace: [],
    lockToken: null,
    lockExpiresAt: null,
    workerId: null,
    repeatKey: null,
    flow: null,
    ...overrides,
  };
}

/** Waits until `predicate` holds, or fails the test after `timeout`. */
export async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  options?: {
    /** How long to keep trying. Defaults to 2000ms. */
    timeout?: number;
    /** How long to wait between attempts. Defaults to 5ms. */
    interval?: number;
    /**
     * The failure message. A function is called only on failure, so a test
     * can gather the state that explains it without paying for that on the
     * happy path.
     */
    message?: string | (() => string | Promise<string>);
  },
): Promise<void> {
  const timeout = options?.timeout ?? 2000;
  const interval = options?.interval ?? 5;
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await Bun.sleep(interval);
  }

  const message =
    typeof options?.message === "function"
      ? await options.message()
      : options?.message;

  throw new Error(message ?? `Condition not met within ${timeout}ms`);
}
