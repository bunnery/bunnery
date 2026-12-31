#!/usr/bin/env bun
/**
 * `bun run test:timings` in every package (and `test:scripts:timings` at the
 * root): re-measures the suite's `bun-timings.json` with the same parallel
 * run `bun run test` makes, under the load guard (`./load-guard.ts`).
 *
 * ```bash
 * cd packages/<pkg> && bun run test:timings
 * ```
 *
 * The run writes into a fresh file outside the package, never into the
 * committed one: `--update-timings` merges rather than repairs, and a
 * malformed file fails `bun run test`, so the old file is not read. The new
 * file replaces `bun-timings.json` only when every test passed and the load
 * guard allows it: the run waits for the 1-minute load to fall to the core
 * count before it starts, and the load when it ends, less the run's own
 * cores, must be at or under it too. Otherwise the committed file is left as
 * it was.
 *
 * It runs the paths the suite's `test` script names (`./__tests__` in
 * `bun test --check --parallel … ./__tests__`), so it measures the files
 * `bun run test` runs and no others; a script naming none runs the whole
 * directory, as `bun test` does.
 *
 * Exit status: the tests' own when they failed, 75 when they passed but the
 * load refused the write, 0 when the file was written.
 */
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import type { LoadSource } from "./load-guard";
import {
  cpuSeconds,
  LOAD_REFUSED,
  loadVerdict,
  MACHINE,
  waitForQuiet,
} from "./load-guard";

/** The committed timings file's name. */
export const TIMINGS_FILE = "bun-timings.json";

/** What {@link refreshTimings} needs. */
export interface RefreshOptions {
  /** The suite's directory: where `bun test` runs and `bun-timings.json` is written. */
  cwd: string;
  /** Where the load and the cores are read; the machine's by default. */
  loadSource?: LoadSource;
  /** Where its lines go. */
  print?: (line: string) => void;
}

/**
 * The `test` script of a `package.json`'s text, if it has one. Throws when
 * the text is not JSON.
 */
export function readTestScript(manifest: string): string | undefined {
  const parsed: unknown = JSON.parse(manifest);
  if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed))
    return undefined;
  const { scripts } = parsed;
  if (typeof scripts !== "object" || scripts === null || !("test" in scripts))
    return undefined;
  return typeof scripts.test === "string" ? scripts.test : undefined;
}

/**
 * The paths a `bun test` command in `script` names, each relative and without
 * a leading `./` or a trailing `/`: `["__tests__"]` for
 * `bun test --check --parallel ./__tests__`, `[]` when it names none. Only an
 * argument starting with `./` or `../` is a path, as `bun test` reads one;
 * a flag's value must follow its `=`. The command ends at `&&`, `||`, `;` or
 * `|`.
 */
export function testRootsOf(script: string): string[] {
  const words = script.trim().split(/\s+/);
  const start = words.findIndex(
    (word, index) => word === "bun" && words[index + 1] === "test",
  );
  if (start === -1) return [];
  const roots: string[] = [];
  for (const word of words.slice(start + 2)) {
    if (["&&", "||", ";", "|"].includes(word)) break;
    if (word.startsWith("./") || word.startsWith("../"))
      roots.push(word.replace(/^\.\//, "").replace(/\/+$/, ""));
  }
  return roots;
}

/**
 * The paths the `test` script in `dir`'s `package.json` hands `bun test`
 * ({@link testRootsOf}); `[]`, the whole directory, without a manifest or a
 * `test` script.
 */
export function suiteTestRoots(dir: string): string[] {
  const manifest = join(dir, "package.json");
  if (!existsSync(manifest)) return [];
  const script = readTestScript(readFileSync(manifest, "utf8"));
  return script === undefined ? [] : testRootsOf(script);
}

/**
 * The files of `files` (relative to the suite) that a run limited to `roots`
 * runs: every one when `roots` is empty.
 */
export function underRoots(
  files: readonly string[],
  roots: readonly string[],
): string[] {
  if (roots.length === 0) return [...files];
  return files.filter((file) =>
    roots.some((root) => file === root || file.startsWith(`${root}/`)),
  );
}

/**
 * The variable a refresh sets on its test run to the absolute path of the
 * timings file it is refreshing; `scripts/__tests__/timings-fresh.test.ts`
 * leaves that one file out.
 */
export const REFRESHING_ENV = "BUNNERY_TIMINGS_REFRESHING";

/** Measures the suite into a scratch file and installs it if the run and the load allow. */
export async function refreshTimings(options: RefreshOptions): Promise<number> {
  const print = options.print ?? ((line: string) => console.log(line));
  const source = options.loadSource ?? MACHINE;
  const target = join(options.cwd, TIMINGS_FILE);
  const quiet = await waitForQuiet(`test-timings: ${target}`, source, print);
  if (!quiet.ok) {
    print(quiet.message);
    return LOAD_REFUSED;
  }
  const started = performance.now();
  const scratch = mkdtempSync(join(tmpdir(), "bunnery-timings-"));
  const measured = join(scratch, TIMINGS_FILE);
  try {
    const child = Bun.spawn({
      cmd: [
        process.execPath,
        "test",
        "--check",
        "--parallel",
        `--timings=${measured}`,
        "--update-timings",
        // The paths `bun run test` names: without them `bun test` runs every
        // test file below the suite, a template's own tests included.
        ...suiteTestRoots(options.cwd).map((root) => `./${root}`),
      ],
      cwd: options.cwd,
      // Names the file being refreshed, which the scripts suite's freshness
      // check then leaves out: stale, it would fail the very run that
      // refreshes it.
      env: { ...process.env, [REFRESHING_ENV]: target },
      stdio: ["ignore", "inherit", "inherit"],
    });
    const code = await child.exited;
    const wall = (performance.now() - started) / 1000;
    if (code !== 0) {
      print(`test-timings: ${target} not written: the tests exited ${code}`);
      return code;
    }
    const verdict = loadVerdict(
      `test-timings: ${target}`,
      quiet.start,
      source.load(),
      source.cores,
      cpuSeconds(child.resourceUsage()) / wall,
    );
    print(verdict.message);
    if (!verdict.ok) return LOAD_REFUSED;
    if (!existsSync(measured)) {
      print(`test-timings: ${target} not written: bun test wrote no timings`);
      return 1;
    }
    copyFileSync(measured, target);
    print(`test-timings: wrote ${target}`);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main)
  process.exit(await refreshTimings({ cwd: process.cwd() }));
