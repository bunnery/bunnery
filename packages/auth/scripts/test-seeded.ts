#!/usr/bin/env bun
/**
 * The order-leak check for @bunnery/auth: every test file in one serial
 * `bun test --randomize --seed=N` run, except better-auth's adapter
 * conformance kit, which runs after it in file order.
 *
 * `bun run test` runs `bun test --parallel`, and `--parallel` implies
 * `--isolate`: every file gets a fresh global object and module registry, so a
 * file that leaks state into the next can never be caught by it. The check
 * for that is a serial run, `bun test --randomize --seed=N`, where the files
 * share one process and run, with their tests, in an order the seed picks.
 *
 * `__tests__/sql/conformance.*.test.ts` cannot take part. They run
 * better-auth's own conformance kit (`@better-auth/test-utils/adapter`)
 * unchanged, and the kit is order-dependent by design: each group of its
 * cases sets up the options, migrations and rows the next relies on. Shuffled,
 * it fails on every engine, and on better-auth's own memory adapter too
 * (#926; measured on seed 860350107: 99 of 468 on SQLite, 73 on Postgres, 90
 * on MySQL, 88 on MariaDB). So those files run in a second, plain `bun test`,
 * in file order, and every other file is shuffled. Asked upstream as
 * better-auth/better-auth#13111: once the kit's groups set up their own
 * options, this split can go.
 *
 * ```bash
 * bun scripts/test-seeded.ts            # a fresh seed, printed first
 * bun scripts/test-seeded.ts --seed 7   # reproduce a run
 * ```
 *
 * The environment is passed through unchanged: with
 * `BUN_AUTH_TEST_{POSTGRES,MYSQL,MARIADB}_URL` (or @bunnery/jobs'
 * `BUN_JOBS_TEST_*_URL`) set, the database suites run in both parts; unset,
 * they skip visibly. The whole package takes about 16 s serially without the
 * URLs and 23 s with them (measured 2026-12-02), so unlike @bunnery/jobs' script
 * this one does not shard.
 *
 * The package is type-checked once first (a bare `bun --check`), and no test
 * runs when that fails. The exit status is 1 when the check or either run
 * fails; the summary gives the command that reproduces each run.
 */
/* eslint-disable no-console -- a CLI entry point: what it prints is its product. */
import type { Subprocess } from "bun";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

/** The package root, whichever directory this was run from. */
const ROOT = resolve(import.meta.dir, "..");

/** The largest seed `bun test --seed` accepts (an unsigned 32-bit integer). */
export const MAX_SEED = 0xffffffff;

/**
 * The file names `bun test` treats as test files: `.test`, `_test`, `.spec` or
 * `_spec` before a JavaScript or TypeScript extension.
 */
export const TEST_FILE_PATTERN =
  /(?:\.test|_test|\.spec|_spec)\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;

/**
 * The test files that run in file order, never shuffled: one per engine of
 * better-auth's adapter conformance kit (`__tests__/sql/conformance.ts`),
 * matched against a path relative to the package root.
 */
export const IN_ORDER_PATTERN =
  /^__tests__\/sql\/conformance\.[^/]+\.test\.ts$/;

/**
 * Every test file under `root`, as `bun test` with no arguments finds them:
 * matching {@link TEST_FILE_PATTERN}, skipping `node_modules` and hidden
 * directories. Paths are relative to `root`, with `/` separators, sorted.
 */
export function discoverTestFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    const entries = readdirSync(join(root, relative), { withFileTypes: true });
    for (const entry of entries) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith("."))
          continue;
        walk(path);
      } else if (entry.isFile() && TEST_FILE_PATTERN.test(entry.name)) {
        found.push(path);
      }
    }
  };
  walk("");
  return found.sort();
}

/** The test files split between the two runs. */
export interface SplitFiles {
  /** The files shuffled by `--randomize`, sorted. */
  randomized: string[];
  /** The files run in file order ({@link IN_ORDER_PATTERN}), sorted. */
  inOrder: string[];
}

/** Splits `files` into the shuffled run and the in-order run. */
export function splitFiles(files: readonly string[]): SplitFiles {
  const sorted = [...files].sort();
  return {
    randomized: sorted.filter((file) => !IN_ORDER_PATTERN.test(file)),
    inOrder: sorted.filter((file) => IN_ORDER_PATTERN.test(file)),
  };
}

/**
 * The `bun test` arguments, after `bun`, for a run over `files`: shuffled
 * with `seed`, or in file order when `seed` is `undefined`.
 */
export function testArgs(files: readonly string[], seed?: number): string[] {
  // `./` makes each argument a path rather than a name filter: a bare
  // `unit.test.ts` would also match any file whose name ends that way.
  return [
    "test",
    ...(seed === undefined ? [] : ["--randomize", `--seed=${seed}`]),
    ...files.map((file) => `./${file}`),
  ];
}

/** The counts a `bun test` run prints at its end. */
export interface TestCounts {
  /** Tests that passed. */
  pass: number;
  /** Tests that failed. */
  fail: number;
  /** Tests skipped (`test.skip`, `skipIf`, an engine with no database URL). */
  skip: number;
  /** Files the run reports having run (`Ran N tests across M files`), or `undefined` when it printed no summary. */
  files: number | undefined;
}

/** Reads the summary `bun test` prints at the end of its output. */
export function parseCounts(output: string): TestCounts {
  const count = (label: string) =>
    Number(new RegExp(`^\\s*(\\d+) ${label}$`, "m").exec(output)?.[1] ?? 0);
  const ran = /^Ran \d+ tests? across (\d+) files?\./m.exec(output);
  return {
    pass: count("pass"),
    fail: count("fail"),
    skip: count("skip"),
    files: ran ? Number(ran[1]) : undefined,
  };
}

/**
 * Why a run counts as failed, or `undefined` when it passed: a signal, no
 * summary (a crash), a failed test, a non-zero exit, or fewer files run than
 * were named.
 */
export function runProblem(
  counts: TestCounts,
  exitCode: number | null,
  signal: string | null,
  expectedFiles: number,
): string | undefined {
  if (signal) return `killed by ${signal}`;
  if (counts.files === undefined)
    return `crashed (exit ${exitCode}, no summary)`;
  if (counts.fail > 0) return `${counts.fail} failed`;
  if (exitCode !== 0) return `exit ${exitCode}`;
  if (counts.files !== expectedFiles)
    return `ran ${counts.files} files, expected ${expectedFiles}`;
  return undefined;
}

/**
 * A copy of the live `process.env`, for a child's explicit `env`: without one,
 * Bun.spawn passes the environment the process started with.
 */
function liveEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/** `1m05s` style, for wall times. */
function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes > 0
    ? `${minutes}m${String(seconds % 60).padStart(2, "0")}s`
    : `${seconds}s`;
}

/** Copies `stream` to `out` as it arrives, and resolves with all of it. */
async function forward(
  stream: ReadableStream<Uint8Array>,
  out: NodeJS.WriteStream,
): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    out.write(chunk);
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** One run's outcome. */
interface RunResult {
  /** `randomized` or `in order`. */
  name: string;
  /** The files it ran, relative to the package root. */
  files: string[];
  /** The seed it was shuffled with, or `undefined` for the in-order run. */
  seed: number | undefined;
  /** Its wall time, in milliseconds. */
  ms: number;
  /** What its summary said. */
  counts: TestCounts;
  /** Why it counts as failed, or `undefined` when it passed. */
  problem: string | undefined;
}

/** What the command line asked for. */
interface CliOptions {
  /** The seed for the randomized run. */
  seed: number;
  /** Whether the seed was given, rather than picked. */
  seedGiven: boolean;
}

/** Parses `argv`, or prints why not and exits 2. */
function parseCli(argv: string[]): CliOptions {
  const usage = "usage: bun scripts/test-seeded.ts [--seed N]";
  const fail = (message: string): never => {
    console.error(`test-seeded: ${message}\n${usage}`);
    process.exit(2);
  };
  let values: { seed?: string; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        seed: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return fail((error as Error).message);
  }
  if (values.help) {
    console.log(usage);
    process.exit(0);
  }
  const seedGiven = values.seed !== undefined;
  const seed = seedGiven
    ? Number(values.seed)
    : crypto.getRandomValues(new Uint32Array(1))[0];
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED)
    fail(
      `--seed must be a whole number from 0 to ${MAX_SEED}, got ${JSON.stringify(values.seed)}`,
    );
  return { seed, seedGiven };
}

/** The CLI: type-check, run the shuffled files, then the in-order ones, summarise. */
async function main(): Promise<number> {
  const options = parseCli(process.argv.slice(2));
  console.log(
    `test-seeded: seed ${options.seed}${options.seedGiven ? "" : " (picked; pass --seed to reproduce)"}`,
  );

  // A bare `bun --check` in the package, never `bun check`, which runs the
  // package's `check` script; and without the variables that switch it to
  // its tagged format for agents.
  const checkStarted = performance.now();
  const check = Bun.spawnSync({
    cmd: [process.execPath, "--check"],
    cwd: ROOT,
    env: Object.fromEntries(
      Object.entries(liveEnvironment()).filter(
        ([name]) => !["AGENT", "CLAUDECODE", "REPL_ID"].includes(name),
      ),
    ),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (check.exitCode !== 0) {
    process.stdout.write(check.stdout);
    process.stderr.write(check.stderr);
    console.error(
      `test-seeded: \`bun --check\` failed (exit ${check.exitCode}); no test was run`,
    );
    return 1;
  }
  console.log(
    `test-seeded: types checked in ${Math.round(performance.now() - checkStarted)}ms (bun --check)`,
  );

  const { randomized, inOrder } = splitFiles(discoverTestFiles(ROOT));
  if (randomized.length === 0) {
    console.error(`test-seeded: no test files under ${ROOT}`);
    return 1;
  }
  console.log(
    `test-seeded: ${randomized.length} files shuffled with seed ${options.seed}, then ${inOrder.length} in file order (${inOrder.join(", ") || "none"})`,
  );

  const env = liveEnvironment();
  let current: Subprocess | undefined;
  let interrupted = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      interrupted = true;
      current?.kill(signal);
      void (current?.exited ?? Promise.resolve()).then(() => {
        console.error(`test-seeded: ${signal}; stopped`);
        process.exit(signal === "SIGINT" ? 130 : 143);
      });
    });
  }

  const run = async (
    name: string,
    files: string[],
    seed: number | undefined,
  ): Promise<RunResult> => {
    console.log(
      `\ntest-seeded: ${name}: bun ${testArgs(files, seed).join(" ")}`,
    );
    const started = performance.now();
    const child = Bun.spawn({
      cmd: [process.execPath, ...testArgs(files, seed)],
      cwd: ROOT,
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    current = child;
    const [out, err, exitCode] = await Promise.all([
      forward(child.stdout, process.stdout),
      forward(child.stderr, process.stderr),
      child.exited,
    ]);
    current = undefined;
    const counts = parseCounts(`${out}\n${err}`);
    return {
      name,
      files,
      seed,
      ms: performance.now() - started,
      counts,
      problem: runProblem(
        counts,
        exitCode,
        child.signalCode ?? null,
        files.length,
      ),
    };
  };

  const results = [await run("randomized", randomized, options.seed)];
  if (!interrupted && inOrder.length > 0)
    results.push(await run("in order", inOrder, undefined));
  // The signal handler exits once the child is gone.
  if (interrupted) await new Promise<never>(() => {});

  console.log(`\nseed ${options.seed}`);
  console.log("run         files  pass  fail  skip  wall     result");
  for (const result of results) {
    const { pass, fail, skip } = result.counts;
    console.log(
      `${result.name.padEnd(10)}  ${String(result.files.length).padStart(5)}  ${String(pass).padStart(4)}  ${String(fail).padStart(4)}  ${String(skip).padStart(4)}  ${duration(result.ms).padEnd(7)}  ${result.problem ?? "ok"}`,
    );
  }
  const failed = results.filter((result) => result.problem !== undefined);
  if (failed.length > 0) {
    for (const result of failed) {
      console.log(
        `\n${result.name} failed (${result.problem}); from packages/auth:\n  bun ${testArgs(result.files, result.seed).join(" ")}`,
      );
    }
    return 1;
  }
  return 0;
}

if (import.meta.main) process.exit(await main());
