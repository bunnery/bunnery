#!/usr/bin/env bun
/**
 * The full gate, from one list: every check the repository's pre-merge gate
 * runs, launched through the heavy-run wrapper in the order that keeps the
 * machine busy, with one results table at the end.
 *
 * ```bash
 * bun scripts/gate.ts                        # the whole gate on this tree
 * bun scripts/gate.ts --dry-run              # the plan: each check's kind, ticket and command
 * bun scripts/gate.ts --list                 # the checks' names and kinds
 * bun scripts/gate.ts --only 'test-ui,cc-*'  # some checks (names, or prefixes ending in *)
 * bun scripts/gate.ts --session comb3        # the tickets' prefix (default: gate)
 * bun scripts/gate.ts --log-dir DIR          # where the logs go
 * ```
 *
 * **The order.** The light checks (type check, lint and format in every
 * directory, the generated-file checks, the timings rule) run directly, one
 * after another, beside everything else. The heavy checks go through
 * `/tmp/claude-1000/bunnery-heavy-run.sh` in three phases:
 *
 * 1. **Main.** Every latency-bound check starts at once: the seeded order
 *    checks, the example directories' pools, the suites that wait on servers
 *    or a browser. They use 0.3 to 1.2 cores each. The CPU-bound checks
 *    (consumer-check, the matrix columns, the larger suites) are fed one at a
 *    time behind them, so the machine stays busy without piling CPU jobs on
 *    each other. A check's kind comes from the wrapper's history when it has
 *    three successful runs or more (median cores under 2: latency-bound), and
 *    from the list below otherwise.
 * 2. **Exclusive.** @bunnery/jobs' suite with the five database URLs, alone
 *    (`HEAVY_EXCLUSIVE=1`).
 * 3. **Alone.** Each example directory's `RUN_ALONE` examples
 *    (`run-all.ts --phase alone`), one directory after another, last, on a
 *    machine this gate no longer loads; then the consumer-checks that pack
 *    @bunnery/ui.
 *
 * A check can wait for others (`after`), in its own phase or an earlier one,
 * never a later one: {@link planErrors} refuses such a plan before anything
 * runs, and a gate in which nothing runs while checks still wait fails them,
 * naming what each waits for, instead of waiting for ever. The
 * consumer-checks that pack @bunnery/ui (its own, and those of the packages
 * whose consumer installs it) wait for every check that serves a UI, the
 * alone phase's included, since packing writes @bunnery/ui's `dist/`, which a
 * UI then serves in place of its source; so they run last.
 *
 * **Nested projects are installed first.** Every directory below the root
 * with a `bun.lock` of its own (outside `docs/`), found from the tree, gets
 * `bun install --frozen-lockfile` before any check starts
 * ({@link installNested}); a failed install stops the gate.
 *
 * **Tickets come from the tree**: `<session>-<check>-<tree>`, where `<tree>`
 * is the first 8 characters of the working tree's git tree id (committed or
 * not, untracked files included, ignored ones not). A changed tree gets new
 * tickets, so it never reads an old tree's result; an unchanged one re-uses
 * each finished check's result and log instead of running it again.
 *
 * The exit status is 1 when any check failed, 2 for a bad command line.
 */
import type { Subprocess } from "bun";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { discoverExamples, EXAMPLE_TIMINGS } from "./examples-runner";
import { isCommandShim } from "./lib/shim";
import type { ConsumerResult } from "./nest-matrix";
import {
  parseBunTest,
  parseRunAll,
  stripAnsi,
  summariseConsumer,
} from "./nest-matrix";
import { discoverTestFiles, readTimings } from "./seeded-shards";
import { suiteTestRoots, underRoots } from "./test-timings";

/** The repository root. */
export const ROOT = resolve(import.meta.dir, "..");

/** The installed heavy-run wrapper (`bun scripts/install-heavy-run.ts`). */
export const WRAPPER = "/tmp/claude-1000/bunnery-heavy-run.sh";

/** The wrapper's history of finished jobs. */
export const HISTORY = "/tmp/claude-1000/bunnery-heavy-history.tsv";

// ── The timings rule ────────────────────────────────────────────────────

/**
 * A `bun-timings.json` (a parallel run's order) is stale when more than this
 * share of the suite's test files have no entry. Measured by simulating
 * `bun test --parallel`'s longest-first order at 16 workers over 200 random
 * choices of untimed files (each runs first, as bun runs them), on the
 * timings of 2026-12-25: at 10% untimed, @bunnery/ui's run grows by at most
 * 3.5% at p90, @bunnery/jobs' by 0.5%; at 20%, by 11% and 2%; at 30%, by 19%
 * and 4.5%.
 */
export const PARALLEL_STALE_SHARE = 0.1;

/**
 * A seeded file (`bun-timings.seeded.json`, balancing the serial shards) is
 * stale past this share: an untimed file counts as the median, so a heavy
 * new one unbalances the shards. Measured with `partitionFiles` on
 * @bunnery/jobs' serial timings over 200 seeds, 4 shards, the longest shard
 * against the fair share at p90: 1.11 with every file timed, 1.17 at 2%
 * untimed, 1.24 at 3%, 1.29 at 5%, 1.44 at 10%.
 */
export const SEEDED_STALE_SHARE = 0.02;

/**
 * An examples directory's `example-timings.json` only orders its pool, like
 * a parallel run, so it takes {@link PARALLEL_STALE_SHARE}.
 */
export const EXAMPLES_STALE_SHARE = PARALLEL_STALE_SHARE;

/** Below this many untimed files nothing is stale, so a small suite does not flap on one new file. */
export const STALE_MIN_FILES = { parallel: 5, seeded: 3, examples: 3 } as const;

/** Which threshold a timings file takes. */
export type TimingsRule = keyof typeof STALE_MIN_FILES;

/** One timings file's state against the files it should cover. */
export interface TimingsState {
  /** The timings file, relative to the repository. */
  file: string;
  /** Which rule applies. */
  rule: TimingsRule;
  /** The files it should time. */
  files: number;
  /** Those with no entry. */
  untimed: number;
  /** Whether that is past the rule's threshold. */
  stale: boolean;
  /** The command that refreshes it, from the repository root. */
  refresh: string;
}

/** Whether `untimed` of `files` is past a rule's threshold. */
export function isStale(
  rule: TimingsRule,
  files: number,
  untimed: number,
): boolean {
  const share =
    rule === "seeded"
      ? SEEDED_STALE_SHARE
      : rule === "examples"
        ? EXAMPLES_STALE_SHARE
        : PARALLEL_STALE_SHARE;
  return untimed >= STALE_MIN_FILES[rule] && untimed > share * files;
}

/** Every examples directory with a `run-all.ts`, relative to the repository, sorted. */
export function exampleDirectories(root: string = ROOT): string[] {
  return [...new Bun.Glob("examples/**/run-all.ts").scanSync({ cwd: root })]
    .filter((path) => !path.includes("node_modules"))
    .map(dirname)
    .sort();
}

/** The files an examples directory's runner skips: those run *by* examples. */
const EXAMPLE_HELPERS =
  /\/(?:handlers|helpers|fixtures|modules|processors)\/|\/cross-process\/(?!main\.ts$)/;

/**
 * Every committed timings file in the repository and how stale it is: each
 * package's and `scripts/`'s `bun-timings.json`, each package's
 * `bun-timings.seeded.json` (a package with a sharded `test:seeded` and no
 * file counts as wholly untimed), and each examples directory's
 * `example-timings.json` (one without it counts as wholly untimed).
 */
export function timingsStates(root: string = ROOT): TimingsState[] {
  const states: TimingsState[] = [];
  const add = (
    dir: string,
    name: string,
    rule: TimingsRule,
    files: readonly string[],
    refresh: string,
  ) => {
    const timings = readTimings(join(root, dir, name)) ?? {};
    const untimed = files.filter((file) => !(file in timings)).length;
    states.push({
      file: join(dir, name),
      rule,
      files: files.length,
      untimed,
      stale: isStale(rule, files.length, untimed),
      refresh,
    });
  };
  const suites = [
    ...[...new Bun.Glob("packages/*/package.json").scanSync({ cwd: root })]
      .map(dirname)
      .sort(),
    "scripts",
  ];
  for (const dir of suites) {
    const full = join(root, dir);
    if (!existsSync(join(full, "bun-timings.json"))) continue;
    // Only the files the suite's `test` script runs (its paths, as
    // `test:timings` measures them); a bench project inside a package is a
    // package of its own.
    const files = underRoots(
      discoverTestFiles(full),
      suiteTestRoots(full),
    ).filter((file) => !file.startsWith("bench/"));
    add(
      dir,
      "bun-timings.json",
      "parallel",
      files,
      dir === "scripts"
        ? "bun run test:scripts:timings"
        : `cd ${dir} && bun run test:timings`,
    );
    // @bunnery/auth's test:seeded is one serial run, with nothing to balance.
    if (
      existsSync(join(full, "scripts", "test-seeded.ts")) &&
      dir !== "packages/auth"
    )
      add(
        dir,
        "bun-timings.seeded.json",
        "seeded",
        files,
        `cd ${dir} && bun run test:seeded --update-timings`,
      );
  }
  for (const dir of exampleDirectories(root)) {
    const files = discoverExamples(join(root, dir), [EXAMPLE_HELPERS]);
    add(
      dir,
      EXAMPLE_TIMINGS,
      "examples",
      files,
      `cd ${dir} && bun run-all.ts --update-timings`,
    );
  }
  return states;
}

/** A line per stale timings file, with the command that refreshes it; empty when none is. */
export function staleTimingsReport(states: readonly TimingsState[]): string[] {
  return states
    .filter((state) => state.stale)
    .map(
      (state) =>
        `${state.file}: ${state.untimed} of ${state.files} files untimed (${Math.round((100 * state.untimed) / state.files)}%); refresh it with: ${state.refresh}`,
    );
}

// ── The checks ──────────────────────────────────────────────────────────

/** How a check runs. */
export type Kind = "light" | "latency" | "cpu" | "exclusive" | "alone";

/** How a check's log is read for its counts. */
export type Parser =
  "bun-test" | "seeded" | "examples" | "consumer" | "matrix" | "exit";

/** Which servers' URLs a check's environment carries. */
export type Servers = "none" | "databases" | "examples";

/** One check of the gate. */
export interface Check {
  /** Its name: letters, digits, `.`, `_` and `-`, as the wrapper's tickets allow. */
  name: string;
  /** How it runs; a latency or CPU kind may be revised from the wrapper's history. */
  kind: Kind;
  /** Its working directory, relative to the repository. */
  cwd: string;
  /** The command. */
  command: string[];
  /** A command run directly in `cwd` before it (an install, a matrix copy); its failure fails the check. */
  prepare?: string[];
  /** Which URLs its environment carries. */
  servers: Servers;
  /** More environment. */
  env?: Record<string, string>;
  /** Its time limit, in seconds. */
  timeoutSeconds: number;
  /** How its log is read. */
  parser: Parser;
  /** Checks that must finish first: names, or prefixes ending in `*`. */
  after?: string[];
}

/** The packages, as their directory names. */
function packageNames(root: string): string[] {
  return [...new Bun.Glob("packages/*/package.json").scanSync({ cwd: root })]
    .map((path) => basename(dirname(path)))
    .sort();
}

/**
 * True when `packages/<name>` is a command shim (a `bin` and no `exports`,
 * `scripts/lib/shim.ts`): it has a suite but nothing to import, so no
 * consumer check.
 */
function isShimPackage(root: string, name: string): boolean {
  return isCommandShim(
    JSON.parse(
      readFileSync(join(root, "packages", name, "package.json"), "utf8"),
    ) as Record<string, never>,
  );
}

/** Every directory whose `package.json` has a `lint` script, relative to the repository. */
function lintDirectories(root: string): string[] {
  const out: string[] = [];
  for (const path of new Bun.Glob("**/package.json").scanSync({ cwd: root })) {
    if (path.includes("node_modules") || path === "package.json") continue;
    try {
      const manifest = JSON.parse(readFileSync(join(root, path), "utf8")) as {
        scripts?: Record<string, string>;
      };
      if (manifest.scripts?.lint !== undefined) out.push(dirname(path));
    } catch {
      // Not a manifest this gate reads (a fixture).
    }
  }
  return out.sort();
}

/**
 * Every project with a `bun.lock` of its own below the root, found from the
 * tree (tracked, and untracked but not ignored, so a new one counts before
 * its commit), each a directory relative to `root`, sorted. The root's lock
 * is the workspace's, installed before the gate; `docs/` holds the plans'
 * evidence, which no check reads; `node_modules` is never in git's view.
 */
export function nestedLockProjects(root: string): string[] {
  const listed = Bun.spawnSync({
    cmd: [
      "git",
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      "*bun.lock",
    ],
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (listed.exitCode !== 0)
    throw new Error(`git ls-files failed: ${listed.stderr.toString().trim()}`);
  const dirs = new Set<string>();
  for (const path of listed.stdout.toString().split("\0")) {
    if (basename(path) !== "bun.lock") continue;
    const dir = dirname(path);
    if (dir === "." || dir === "docs" || dir.startsWith("docs/")) continue;
    if (dir.split("/").includes("node_modules")) continue;
    if (!existsSync(join(root, dir, "package.json"))) continue;
    if (!existsSync(join(root, path))) continue; // deleted, not yet committed
    dirs.add(dir);
  }
  return [...dirs].sort();
}

/** The command that installs one nested project, as its lock says. */
export const NESTED_INSTALL = ["bun", "install", "--frozen-lockfile"] as const;

/**
 * Installs every nested project ({@link nestedLockProjects}) frozen, one
 * after another, before any check runs, so the type check and every check in
 * such a directory read what its lock records. Each install's output goes to
 * `install-<slug>.log` in `logDir`. Resolves the directories whose install
 * failed, with their logs.
 */
export async function installNested(
  root: string,
  logDir: string,
  print: (line: string) => void,
): Promise<{ dir: string; log: string }[]> {
  mkdirSync(logDir, { recursive: true });
  const failed: { dir: string; log: string }[] = [];
  const dirs = nestedLockProjects(root);
  for (const dir of dirs) {
    const log = join(logDir, `install-${dir.replaceAll(/[^\w.-]+/g, "-")}.log`);
    const out = openSync(log, "w");
    try {
      const child = Bun.spawn({
        cmd: [...NESTED_INSTALL],
        cwd: join(root, dir),
        stdout: out,
        stderr: out,
      });
      if ((await child.exited) !== 0) failed.push({ dir, log });
    } finally {
      closeSync(out);
    }
  }
  print(
    `gate: installed ${dirs.length - failed.length} nested projects frozen${failed.length > 0 ? `, ${failed.length} failed` : ""}`,
  );
  return failed;
}

/** A check name from a path: `examples/ui/jobs` → `ui-jobs`. */
const slug = (path: string): string =>
  path.replace(/^examples\//, "").replaceAll(/[^\w.-]+/g, "-");

/**
 * How many seeds of @bunnery/ui's sharded order check one gate runs: three,
 * where two serial seeds ran before, since a 4-shard seed sees a pair a third
 * as often as a serial one.
 */
export const UI_SEEDS = 3;

/**
 * How long the site's `pages` check may take, in seconds: about 1.5 times
 * its measured run. On 2026-12-30 the gate's run followed 712 of 745 pages in
 * 4554 s (about 6.4 s of wall time a page, 4 at once, 0.5 cores) before the
 * hour it then had ran out, so the whole site takes about 4800 s. Splitting
 * it gains nothing: one section of 30 pages took 142.6 s at 4 at once,
 * 126.7 s at 12, and 132.2 s as three runs of 4 side by side, each page
 * slower by as much as more ran at once (a shared limit, not the CPU). The
 * runs pack the checkout's packages too, and two packing one package at once
 * can race. Raise it as the site grows: a page adds about 6.4 s.
 */
export const SITE_PAGES_TIMEOUT_SECONDS = 7200;

/** The Nest columns a gate runs (CLAUDE.md, "Nest versions"). */
export const NEST_COLUMNS = ["11.2.7", "12.2.0", "11.2.12"] as const;

/** The better-auth columns a gate runs. */
export const BETTER_AUTH_COLUMNS = ["1.7.8"] as const;

/** Package suites that wait on servers or a browser more than they compute. */
const LATENCY_SUITES = new Set([
  "cache",
  "auth",
  "sql",
  "signatures",
  "contract",
  "i18n",
  "encryption",
]);

/** The checks whose servers read @bunnery/ui's `dist/`, which packing writes. */
const UI_READERS = [
  "test-ui",
  "seeded-ui-*",
  "examples-ui-*",
  "alone-ui-*",
  "examples-nest",
  "playground-security",
];

/**
 * The gate: every check. `matrixBase` is where the matrix copies go, so a
 * gate never shares one with another session's.
 */
export function gateChecks(root: string, matrixBase: string): Check[] {
  const checks: Check[] = [];
  const light = (name: string, cwd: string, command: string[]) =>
    checks.push({
      name,
      kind: "light",
      cwd,
      command,
      servers: "none",
      timeoutSeconds: 900,
      parser: name === "timings" ? "bun-test" : "exit",
    });
  const heavy = (
    check: Omit<Check, "servers" | "timeoutSeconds"> &
      Partial<Pick<Check, "servers" | "timeoutSeconds">>,
  ) => checks.push({ servers: "none", timeoutSeconds: 2400, ...check });

  light("typecheck", ".", ["bun", "scripts/typecheck.ts"]);
  light("timings", "scripts", [
    "bun",
    "test",
    "./__tests__/timings-fresh.test.ts",
  ]);
  for (const dir of lintDirectories(root))
    light(`lint-${slug(dir)}`, dir, [
      "bash",
      "-c",
      "bun run lint && bun run format:check",
    ]);
  light("lint-scripts", ".", [
    "bash",
    "-c",
    "bun run lint:scripts && bun run format:check:scripts && bun run format:check",
  ]);
  light("rename", ".", ["bun", "scripts/rename.ts", "--check"]);
  light("build-skill", ".", ["bun", "scripts/build-skill.ts", "--check"]);
  light("docs-sync", ".", ["bun", "scripts/docsSync.ts"]);
  light("ui-generated", "packages/ui", [
    "bash",
    "-c",
    "bun run check:messages && bun run i18n:check && bun run check:client",
  ]);
  light("playground-client", "playground", ["bun", "run", "check:client"]);
  light("site-snippets", "site", ["bun", "run", "snippets"]);
  light("site-build", "site", ["bun", "run", "build"]);

  // Latency-bound: the order checks, the example pools, the waiting suites.
  for (let seed = 1; seed <= UI_SEEDS; seed++)
    heavy({
      name: `seeded-ui-${seed}`,
      kind: "latency",
      cwd: "packages/ui",
      command: ["bun", "run", "test:seeded"],
      parser: "seeded",
      timeoutSeconds: 3000,
    });
  heavy({
    name: "seeded-jobs",
    kind: "latency",
    cwd: "packages/jobs",
    command: ["bun", "run", "test:seeded"],
    parser: "seeded",
  });
  heavy({
    name: "seeded-auth",
    kind: "latency",
    cwd: "packages/auth",
    command: ["bun", "run", "test:seeded"],
    parser: "seeded",
    servers: "databases",
  });
  const examples = exampleDirectories(root);
  const sqlite = examples.includes("examples/jobs");
  for (const dir of examples)
    heavy({
      name: `examples-${slug(dir)}`,
      kind: "latency",
      cwd: dir,
      command: ["bun", "run-all.ts", "--phase", "pooled"],
      parser: "examples",
      servers: "examples",
      env: { EXAMPLE_DRIVER: "memory" },
    });
  if (sqlite)
    heavy({
      name: "examples-jobs-sqlite",
      kind: "latency",
      cwd: "examples/jobs",
      command: ["bun", "run-all.ts", "--phase", "pooled"],
      parser: "examples",
      servers: "examples",
      env: { EXAMPLE_DRIVER: "sqlite" },
    });
  heavy({
    name: "site-test",
    kind: "latency",
    cwd: "site",
    command: ["bun", "run", "test"],
    parser: "bun-test",
  });
  heavy({
    name: "site-pages",
    kind: "latency",
    cwd: "site",
    command: ["bun", "run", "pages"],
    parser: "exit",
    timeoutSeconds: SITE_PAGES_TIMEOUT_SECONDS,
  });
  heavy({
    name: "playground-security",
    kind: "latency",
    cwd: "playground",
    command: ["bun", "run", "test:security"],
    parser: "bun-test",
  });
  heavy({
    name: "template-test",
    kind: "latency",
    cwd: "templates/compute-provider",
    prepare: ["bun", "install", "--frozen-lockfile"],
    command: ["bun", "run", "test"],
    parser: "bun-test",
  });

  // The package suites; @bunnery/jobs' with its servers is the exclusive phase.
  for (const name of packageNames(root)) {
    if (name === "jobs") continue;
    heavy({
      name: `test-${name}`,
      kind: LATENCY_SUITES.has(name) ? "latency" : "cpu",
      cwd: `packages/${name}`,
      command: ["bun", "run", "test"],
      parser: "bun-test",
      servers: "databases",
    });
  }

  // CPU-bound, fed one at a time.
  heavy({
    name: "test-scripts",
    kind: "cpu",
    cwd: ".",
    command: ["bun", "run", "test:scripts"],
    parser: "bun-test",
  });
  heavy({
    name: "template-types",
    kind: "cpu",
    cwd: "templates/compute-provider",
    command: ["bun", "scripts/check-types.ts"],
    parser: "exit",
    after: ["template-test"],
  });
  for (const version of NEST_COLUMNS) {
    const dir = join(matrixBase, "nest");
    heavy({
      name: `nest-${version}`,
      kind: "cpu",
      cwd: ".",
      prepare: [
        "bun",
        "scripts/nest-matrix.ts",
        "--dir",
        dir,
        "--prepare",
        version,
      ],
      command: [
        "bun",
        "scripts/nest-matrix.ts",
        "--dir",
        dir,
        "--run",
        version,
      ],
      parser: "matrix",
      timeoutSeconds: 1800,
    });
  }
  for (const version of BETTER_AUTH_COLUMNS) {
    const dir = join(matrixBase, "better-auth");
    heavy({
      name: `better-auth-${version}`,
      kind: "cpu",
      cwd: ".",
      prepare: [
        "bun",
        "scripts/better-auth-matrix.ts",
        "--dir",
        dir,
        "--prepare",
        version,
      ],
      command: [
        "bun",
        "scripts/better-auth-matrix.ts",
        "--dir",
        dir,
        "--run",
        version,
      ],
      parser: "matrix",
      timeoutSeconds: 1800,
    });
  }
  const consumerCheck = (name: string, packsUi: boolean) =>
    heavy({
      name: `cc-${name}`,
      kind: packsUi ? "alone" : "cpu",
      cwd: ".",
      command: [
        "bun",
        "scripts/consumer-check.ts",
        `packages/${name}`,
        "--reuse",
      ],
      parser: "consumer",
      ...(packsUi ? { after: UI_READERS } : {}),
      timeoutSeconds: 1800,
    });
  const packingUi = packageNames(root).filter((name) => packsUi(root, name));
  for (const name of packageNames(root))
    if (!packingUi.includes(name) && !isShimPackage(root, name))
      consumerCheck(name, false);

  heavy({
    name: "test-jobs",
    kind: "exclusive",
    cwd: "packages/jobs",
    command: ["bun", "run", "test"],
    parser: "bun-test",
    servers: "databases",
  });

  for (const dir of examples)
    heavy({
      name: `alone-${slug(dir)}`,
      kind: "alone",
      cwd: dir,
      command: ["bun", "run-all.ts", "--phase", "alone"],
      parser: "examples",
      servers: "examples",
      env: { EXAMPLE_DRIVER: "memory" },
    });
  if (sqlite)
    heavy({
      name: "alone-jobs-sqlite",
      kind: "alone",
      cwd: "examples/jobs",
      command: ["bun", "run-all.ts", "--phase", "alone"],
      parser: "examples",
      servers: "examples",
      env: { EXAMPLE_DRIVER: "sqlite" },
    });
  // Last: they write @bunnery/ui's `dist/`, which every UI check would read.
  for (const name of packingUi) consumerCheck(name, true);
  return checks;
}

/**
 * Whether a package's consumer-check packs @bunnery/ui, whose `prepack`
 * writes its `dist/`: @bunnery/ui's own, and any whose `consumer-check.json`
 * lists it among the workspace dependencies it packs.
 */
export function packsUi(root: string, name: string): boolean {
  if (name === "ui") return true;
  try {
    const config = JSON.parse(
      readFileSync(join(root, "packages", name, "consumer-check.json"), "utf8"),
    ) as { workspaceDependencies?: string[] };
    return (config.workspaceDependencies ?? []).includes("packages/ui");
  } catch {
    return false;
  }
}

/**
 * The order the phases run in: the light lane beside them all (0), the main
 * phase (1), the exclusive one (2), the alone one (3).
 */
const PHASE: Record<Kind, number> = {
  light: 0,
  latency: 1,
  cpu: 1,
  exclusive: 2,
  alone: 3,
};

/**
 * What is wrong with a plan's `after` lists, a line each; empty when nothing
 * is. `all` is the whole gate, against which a name is known (an `--only`
 * plan leaves some out, and waits only for those it runs). A check may wait
 * for one in an earlier phase, or in the main phase for another there, or in
 * a one-at-a-time phase for one before it; never for one in a later phase,
 * nor for one after it in a one-at-a-time phase, nor for a name no check of
 * the gate has. A light check waits for nothing.
 */
export function planErrors(
  checks: readonly Check[],
  all: readonly Check[] = checks,
): string[] {
  const errors: string[] = [];
  checks.forEach((check, index) => {
    const after = check.after ?? [];
    if (check.kind === "light" && after.length > 0) {
      errors.push(
        `${check.name}: a light check runs at once, so it cannot wait for ${after.join(", ")}`,
      );
      return;
    }
    for (const pattern of after) {
      if (!all.some((other) => matches(other.name, [pattern])))
        errors.push(
          `${check.name}: waits for ${pattern}, which no check of the gate is`,
        );
      checks.forEach((target, position) => {
        if (target === check || !matches(target.name, [pattern])) return;
        const mine = PHASE[check.kind];
        const theirs = PHASE[target.kind];
        if (theirs > mine)
          errors.push(
            `${check.name}: waits for ${target.name}, which runs in a later phase (${target.kind}, after ${check.kind})`,
          );
        else if (theirs === mine && mine >= 2 && position > index)
          errors.push(
            `${check.name}: waits for ${target.name}, which runs after it in the ${check.kind} phase, one at a time`,
          );
      });
    }
  });
  return errors;
}

/** Whether `name` matches a list of names and `*`-ended prefixes. */
export function matches(name: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) =>
    pattern.endsWith("*")
      ? name.startsWith(pattern.slice(0, -1))
      : name === pattern,
  );
}

// ── Tickets and history ─────────────────────────────────────────────────

/**
 * The working tree's git tree id: HEAD plus every change and untracked file
 * (`.gitignore` honoured), written through a temporary index so the real one
 * is never touched.
 */
export function treeId(root: string = ROOT): string {
  const index = join(tmpdir(), `gate-index-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    for (const args of [["read-tree", "HEAD"], ["add", "-A"], ["write-tree"]]) {
      const step = Bun.spawnSync({
        cmd: ["git", ...args],
        cwd: root,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      if (step.exitCode !== 0)
        throw new Error(
          `git ${args.join(" ")} failed: ${step.stderr.toString().trim()}`,
        );
      if (args[0] === "write-tree") return step.stdout.toString().trim();
    }
    throw new Error("unreachable");
  } finally {
    rmSync(index, { force: true });
  }
}

/** A wrapper ticket, `<session>-<check>-<tree>`, in the characters the wrapper allows. */
export function ticketFor(
  session: string,
  check: string,
  tree: string,
): string {
  return `${session}-${check}-${tree.slice(0, 8)}`.replaceAll(/[^\w.-]/g, "-");
}

/** One finished job in the wrapper's history. */
export interface HistoryRow {
  /** When it finished, in epoch seconds. */
  epoch: number;
  /** The job's key. */
  key: string;
  /** Its wall time, in seconds. */
  seconds: number;
  /** Its exit status. */
  exit: number;
  /** The cores it used on average, when recorded. */
  cores: number | undefined;
}

/** The wrapper's history, or nothing when there is none. */
export function readHistory(path: string = HISTORY): HistoryRow[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((fields) => fields.length >= 4 && /^\d+$/.test(fields[0] ?? ""))
    .map((fields) => {
      const cores = fields[5];
      return {
        epoch: Number(fields[0]),
        key: fields[1] ?? "",
        seconds: Number(fields[2]),
        exit: Number(fields[3]),
        cores:
          cores !== undefined && cores !== "" && Number.isFinite(Number(cores))
            ? Number(cores)
            : undefined,
      };
    });
}

/** The median of some numbers (they must be some). */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * A latency or CPU check's kind from its key's history: with three
 * successful runs or more (the last ten counted), latency-bound when their
 * median cores is under 2 and CPU-bound otherwise; the given kind when there
 * are fewer. Any other kind stays.
 */
export function kindFromHistory(kind: Kind, rows: readonly HistoryRow[]): Kind {
  if (kind !== "latency" && kind !== "cpu") return kind;
  const cores = rows
    .filter((row) => row.exit === 0 && row.cores !== undefined)
    .slice(-10)
    .map((row) => row.cores ?? 0);
  if (cores.length < 3) return kind;
  return median(cores) < 2 ? "latency" : "cpu";
}

// ── Reading the logs ────────────────────────────────────────────────────

/** What a check's log says in a few words, and whether it shows a failure. */
export interface Counts {
  /** For the table: `4068 pass, 0 fail, 12 skip`. */
  text: string;
  /** Whether the log itself reports a failure. */
  failed: boolean;
  /** Whether the log carries the summary its parser expects. */
  found: boolean;
}

/**
 * The last `bun test` summary in a log: the count lines (`N pass`, `N fail`,
 * …) right above its last `Ran N tests across M files` line. A test that
 * runs `bun test` itself (a fixture run) prints a summary of its own earlier
 * in the log, which is not the suite's. The whole log when it has no
 * summary line.
 */
export function finalBunTestSummary(log: string): string {
  const lines = log.split("\n");
  const ran = lines.findLastIndex((line) =>
    /Ran \d+ tests? across \d+ files?/.test(line),
  );
  if (ran === -1) return log;
  let start = ran;
  while (
    start > 0 &&
    /^\s*\d+ (?:pass|fail|skip|todo|expect\(\) calls)$/.test(
      lines[start - 1] ?? "",
    )
  )
    start -= 1;
  return lines.slice(start, ran + 1).join("\n");
}

/** Reads a log by its check's parser. `saved` is consumer-check's `--save` file. */
export function readCounts(
  parser: Parser,
  log: string,
  saved?: string,
): Counts {
  const text = stripAnsi(log);
  const none = { text: "no summary", failed: false, found: false };
  if (parser === "bun-test") {
    const summary = parseBunTest(finalBunTestSummary(text));
    return summary
      ? {
          text: `${summary.pass} pass, ${summary.fail} fail, ${summary.skip} skip`,
          failed: summary.fail > 0,
          found: true,
        }
      : none;
  }
  if (parser === "seeded") {
    const seed = /test-seeded: seed (\d+)/.exec(text)?.[1];
    // jobs' and ui's `total` row, or auth's two rows.
    const rows = [
      ...text.matchAll(
        /^(?:total|randomized|in order)\s+\d+\s+(\d+)\s+(\d+)\s+(\d+)/gm,
      ),
    ];
    if (rows.length === 0) return none;
    const sum = (index: number) =>
      rows.reduce((total, row) => total + Number(row[index]), 0);
    return {
      text: `seed ${seed ?? "?"}: ${sum(1)} pass, ${sum(2)} fail, ${sum(3)} skip`,
      failed: sum(2) > 0,
      found: true,
    };
  }
  if (parser === "examples") {
    const summary = parseRunAll(text);
    return summary
      ? {
          text: `${summary.passed} passed, ${summary.skipped} skipped, ${summary.failed} failed`,
          failed: summary.failed > 0,
          found: true,
        }
      : none;
  }
  if (parser === "consumer") {
    if (saved === undefined || !existsSync(saved))
      return { ...none, text: "no saved result" };
    try {
      const summary = summariseConsumer(
        JSON.parse(readFileSync(saved, "utf8")) as ConsumerResult,
      );
      return {
        text: `${summary.ok}/${summary.cells} cells OK, ${summary.runtimeOk}/${summary.runtime} imports, ${summary.leaks} leaks`,
        failed: summary.failures.length > 0,
        found: true,
      };
    } catch {
      return { ...none, text: "unreadable saved result" };
    }
  }
  if (parser === "matrix") {
    const line = /\d+ version\(s\), (\d+) of (\d+) checks passed/.exec(text);
    return line
      ? {
          text: `${line[1]} of ${line[2]} checks passed`,
          failed: line[1] !== line[2],
          found: true,
        }
      : none;
  }
  return { text: "", failed: false, found: true };
}

// ── Running ─────────────────────────────────────────────────────────────

/** One check's outcome. */
export interface Result {
  /** The check. */
  check: Check;
  /** The kind it ran as. */
  kind: Kind;
  /** Whether it passed, and whether the result is an earlier run's on this tree. */
  status: "pass" | "FAIL" | "reused-pass" | "reused-FAIL";
  /** Its exit status. */
  exitCode: number;
  /** Its wall time in this gate, in seconds (0 when reused). */
  seconds: number;
  /** The cores the wrapper recorded for it, when it did. */
  cores: number | undefined;
  /** What its log says. */
  counts: Counts;
  /** Its log. */
  log: string;
  /** Its ticket, for a heavy check. */
  ticket: string | undefined;
}

/** What {@link runGate} needs besides the checks. */
export interface GateOptions {
  /** The repository. */
  root: string;
  /** The tickets' prefix. */
  session: string;
  /** The tree id the tickets carry. */
  tree: string;
  /** Where the logs go. */
  logDir: string;
  /** The heavy-run wrapper to launch heavy checks through. */
  wrapper: string;
  /** The wrapper's history file. */
  history: string;
  /** The environment of each server set. */
  servers: Record<Exclude<Servers, "none">, Record<string, string>>;
  /** Where progress lines go. */
  print: (line: string) => void;
}

/**
 * Variables the checks never inherit: those that switch `bun --check` to its
 * tagged format for agents, and the heavy-run wrapper's own, which the gate
 * sets per check. A `HEAVY_EXCLUSIVE=1` left in the caller's shell made every
 * check exclusive, and an inherited `HEAVY_RERUN=1` would re-run every check a
 * ticket had already answered.
 */
const DROPPED_ENV = [
  "AGENT",
  "CLAUDECODE",
  "REPL_ID",
  "HEAVY_EXCLUSIVE",
  "HEAVY_MODE",
  "HEAVY_RERUN",
  "HEAVY_TICKET",
];

/** The environment the checks start from: the live one, less {@link DROPPED_ENV}. */
function baseEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !DROPPED_ENV.includes(name)) env[name] = value;
  return env;
}

/** Spawns a command with its output into `log`, resolving its exit status. */
async function spawnTo(
  cmd: string[],
  cwd: string,
  env: Record<string, string>,
  log: string,
  append: boolean,
  children: Set<Subprocess>,
): Promise<number> {
  const fd = openSync(log, append ? "a" : "w");
  try {
    // Its own process group, so a signal to the gate reaches what it started.
    const child = Bun.spawn({
      cmd,
      cwd,
      env,
      stdin: "ignore",
      stdout: fd,
      stderr: fd,
      detached: true,
    });
    children.add(child);
    const code = await child.exited;
    children.delete(child);
    return code;
  } finally {
    closeSync(fd);
  }
}

/** The wrapper's key for a command in a directory (`bunnery-heavy-run.sh --key`). */
function wrapperKey(
  wrapper: string,
  cwd: string,
  command: string[],
): string | undefined {
  const out = Bun.spawnSync({
    cmd: [wrapper, "--key", ...command],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return out.exitCode === 0 ? out.stdout.toString().trim() : undefined;
}

/** The command the wrapper runs for a heavy check. */
function wrapped(check: Check, command: readonly string[]): string[] {
  return [
    "nice",
    "-n",
    "10",
    "timeout",
    String(check.timeoutSeconds),
    ...command,
  ];
}

/**
 * Runs the checks: the light ones one after another in their own lane, the
 * heavy ones by phase (see the module's notes). Resolves every result, in
 * the checks' order.
 */
export async function runGate(
  checks: readonly Check[],
  options: GateOptions,
): Promise<Result[]> {
  mkdirSync(options.logDir, { recursive: true });
  const children = new Set<Subprocess>();
  const stop = (signal: "SIGINT" | "SIGTERM") => {
    for (const child of children) {
      try {
        process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
    }
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  const onInt = () => stop("SIGINT");
  const onTerm = () => stop("SIGTERM");
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onTerm);

  const history = readHistory(options.history);
  const results = new Map<string, Result>();
  const done = new Set<string>();
  const env = baseEnvironment();

  const finish = (result: Result) => {
    results.set(result.check.name, result);
    done.add(result.check.name);
    const cores =
      result.cores === undefined ? "" : `, ${result.cores.toFixed(1)} cores`;
    options.print(
      `gate: ${result.status.padEnd(11)} ${result.check.name} (${Math.round(result.seconds)}s${cores}) ${result.counts.text}`,
    );
  };

  const runLight = async (check: Check): Promise<void> => {
    const log = join(options.logDir, `${check.name}.log`);
    const started = performance.now();
    const code = await spawnTo(
      ["timeout", String(check.timeoutSeconds), ...check.command],
      resolve(options.root, check.cwd),
      env,
      log,
      false,
      children,
    );
    const counts = readCounts(check.parser, readFileSync(log, "utf8"));
    finish({
      check,
      kind: "light",
      status: code === 0 && !counts.failed ? "pass" : "FAIL",
      exitCode: code,
      seconds: (performance.now() - started) / 1000,
      cores: undefined,
      counts,
      log,
      ticket: undefined,
    });
  };

  const runHeavy = async (check: Check, kind: Kind): Promise<void> => {
    const cwd = resolve(options.root, check.cwd);
    const log = join(options.logDir, `${check.name}.log`);
    const saved =
      check.parser === "consumer"
        ? join(options.logDir, `${check.name}.json`)
        : undefined;
    const command = wrapped(
      check,
      saved ? [...check.command, "--save", saved] : check.command,
    );
    const ticket = ticketFor(options.session, check.name, options.tree);
    const checkEnv: Record<string, string> = {
      ...env,
      ...(check.servers === "none" ? {} : options.servers[check.servers]),
      ...check.env,
      HEAVY_TICKET: ticket,
      ...(kind === "exclusive" ? { HEAVY_EXCLUSIVE: "1" } : {}),
    };
    const started = performance.now();
    const startedEpoch = Math.floor(Date.now() / 1000);
    // An earlier gate on this tree ran it if its log has a summary: keep that
    // log, and take the wrapper's answer into a side file.
    const earlier =
      existsSync(log) &&
      readCounts(check.parser, readFileSync(log, "utf8"), saved).found;
    const target = earlier
      ? join(options.logDir, `${check.name}.attach.log`)
      : log;
    let code = 0;
    if (check.prepare && !earlier) {
      code = await spawnTo(
        check.prepare,
        cwd,
        checkEnv,
        target,
        false,
        children,
      );
      if (code !== 0)
        appendFileSync(
          target,
          `\ngate: prepare failed (exit ${code}): ${check.prepare.join(" ")}\n`,
        );
    }
    if (code === 0)
      code = await spawnTo(
        [options.wrapper, ...command],
        cwd,
        checkEnv,
        target,
        check.prepare !== undefined && !earlier,
        children,
      );
    const reused =
      earlier &&
      /ticket \S+ finished with exit/.test(readFileSync(target, "utf8"));
    const counts = readCounts(
      check.parser,
      readFileSync(reused || !earlier ? log : target, "utf8"),
      saved,
    );
    const key = wrapperKey(options.wrapper, cwd, command);
    const row =
      key === undefined
        ? undefined
        : readHistory(options.history).findLast(
            (entry) => entry.key === key && entry.epoch >= startedEpoch,
          );
    const passed =
      code === 0 && !counts.failed && (counts.found || check.parser === "exit");
    finish({
      check,
      kind,
      status: reused
        ? passed
          ? "reused-pass"
          : "reused-FAIL"
        : passed
          ? "pass"
          : "FAIL",
      exitCode: code,
      seconds: reused ? 0 : (performance.now() - started) / 1000,
      cores: row?.cores,
      counts,
      log: reused || !earlier ? log : target,
      ticket,
    });
  };

  const kindOf = (check: Check): Kind => {
    if (check.kind !== "latency" && check.kind !== "cpu") return check.kind;
    const key = wrapperKey(
      options.wrapper,
      resolve(options.root, check.cwd),
      wrapped(check, check.command),
    );
    return key === undefined
      ? check.kind
      : kindFromHistory(
          check.kind,
          history.filter((row) => row.key === key),
        );
  };

  const selected = checks.map((check) => check.name);
  /** The `after` patterns of a check that some selected check still owes. */
  const unmet = (check: Check) =>
    (check.after ?? []).filter((pattern) =>
      selected
        .filter((name) => matches(name, [pattern]))
        .some((name) => !done.has(name)),
    );
  const ready = (check: Check) => unmet(check).length === 0;

  // The stall guard: checks wait while nothing runs that could free them
  // (no heavy check, and the light lane done) only in a plan that waits for
  // a check that never comes, which `planErrors` refuses; were one to get
  // through, its waiters fail here, named, rather than the gate waiting for
  // ever.
  let running = 0;
  let lightDone = false;
  const waiting = new Set<Check>();
  const stalled = new Set<Check>();
  const failStalled = () => {
    if (running > 0 || !lightDone || waiting.size === 0) return;
    if ([...waiting].some(ready)) return;
    const named = [...waiting].map(
      (check) => `${check.name} (waits for ${unmet(check).join(", ")})`,
    );
    options.print(
      `gate: STALLED: nothing is running and ${waiting.size} check(s) wait for checks that will not finish: ${named.join("; ")}`,
    );
    for (const check of waiting) {
      stalled.add(check);
      const log = join(options.logDir, `${check.name}.log`);
      const reason = `never started: it waits for ${unmet(check).join(", ")}, and nothing that runs can finish them`;
      writeFileSync(log, `gate: ${reason}\n`);
      finish({
        check,
        kind: check.kind,
        status: "FAIL",
        exitCode: -1,
        seconds: 0,
        cores: undefined,
        counts: { text: reason, failed: true, found: false },
        log,
        ticket: undefined,
      });
    }
    waiting.clear();
  };
  /**
   * Waits until a check may start, and counts it as running from then (in
   * the same step, so no other waiter sees a moment with nothing running);
   * false when the stall guard failed it.
   */
  const waitReady = async (check: Check): Promise<boolean> => {
    waiting.add(check);
    for (;;) {
      if (stalled.has(check)) return false;
      if (ready(check)) {
        running += 1;
        waiting.delete(check);
        return true;
      }
      failStalled();
      if (stalled.has(check)) return false;
      await Bun.sleep(1000);
    }
  };
  /** Runs a check already counted as running, and stops counting it. */
  const runCounted = async (check: Check, kind: Kind): Promise<void> => {
    try {
      await runHeavy(check, kind);
    } finally {
      running -= 1;
    }
  };

  const light = checks.filter((check) => check.kind === "light");
  const heavy = checks
    .filter((check) => check.kind !== "light")
    .map((check) => ({ check, kind: kindOf(check) }));
  for (const { check, kind } of heavy)
    if (kind !== check.kind)
      options.print(
        `gate: ${check.name} runs as ${kind}, from the wrapper's history (listed as ${check.kind})`,
      );

  const lightLane = (async () => {
    for (const check of light) await runLight(check);
    lightDone = true;
  })();

  // Phase 1: every latency-bound check at once, the CPU-bound ones one at a
  // time behind them; a check waits for those it comes after.
  // Every main-phase check counts as waiting from the start, so a check
  // that has not reached its lane yet is never taken for one that cannot.
  for (const { check, kind } of heavy)
    if (kind === "latency" || kind === "cpu") waiting.add(check);
  const cpuLane = (async () => {
    const queue = heavy.filter(({ kind }) => kind === "cpu");
    while (queue.length > 0) {
      for (let index = queue.length - 1; index >= 0; index--)
        if (stalled.has(queue[index].check)) queue.splice(index, 1);
      const next = queue.findIndex(({ check }) => ready(check));
      if (next === -1) {
        failStalled();
        if (queue.length > 0) await Bun.sleep(1000);
        continue;
      }
      const [entry] = queue.splice(next, 1);
      if (entry) {
        running += 1;
        waiting.delete(entry.check);
        await runCounted(entry.check, entry.kind);
      }
    }
  })();
  await Promise.all([
    ...heavy
      .filter(({ kind }) => kind === "latency")
      .map(async ({ check, kind }) => {
        if (await waitReady(check)) await runCounted(check, kind);
      }),
    cpuLane,
  ]);
  // Phases 2 and 3, one check at a time, each after what it waits for.
  for (const phase of ["exclusive", "alone"] as const)
    for (const { check, kind } of heavy.filter((entry) => entry.kind === phase))
      if (await waitReady(check)) await runCounted(check, kind);
  await lightLane;

  process.off("SIGINT", onInt);
  process.off("SIGTERM", onTerm);
  return checks.flatMap((check) => results.get(check.name) ?? []);
}

/** The results table, a line per check, and its tab-separated twin for the record. */
export function formatResults(
  results: readonly Result[],
  root: string,
): { table: string; tsv: string } {
  const header = ["check", "kind", "status", "wall", "cores", "counts", "log"];
  const rows = results.map((result) => [
    result.check.name,
    result.kind,
    result.status,
    `${Math.round(result.seconds)}s`,
    result.cores === undefined ? "" : result.cores.toFixed(1),
    result.counts.text,
    relative(root, result.log).startsWith("..")
      ? result.log
      : relative(root, result.log),
  ]);
  const widths = header.map((title, index) =>
    Math.max(title.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, index) =>
        index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0),
      )
      .join("  ");
  return {
    table: [line(header), ...rows.map(line)].join("\n"),
    tsv: [header, ...rows].map((cells) => cells.join("\t")).join("\n"),
  };
}

/** The `export NAME=value` lines a command prints, as a record. */
export function parseExports(text: string): Record<string, string> {
  return Object.fromEntries(
    [...text.matchAll(/^export ([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((match) => [
      match[1] ?? "",
      (match[2] ?? "").replace(/^"(.*)"$/, "$1"),
    ]),
  );
}

/**
 * The servers' environments: the suites' URLs from
 * `setup-databases.ts --print-env`, and the examples' `EXAMPLE_<X>_URL`,
 * which name the same servers as `BUN_JOBS_TEST_<X>_URL`.
 */
export function serverEnvironments(
  databases: Record<string, string>,
): GateOptions["servers"] {
  const examples: Record<string, string> = {};
  for (const [name, value] of Object.entries(databases)) {
    const match =
      /^BUN_JOBS_TEST_(REDIS|POSTGRES|MARIADB|MYSQL|MONGODB)_URL$/.exec(name);
    if (match) examples[`EXAMPLE_${match[1]}_URL`] = value;
  }
  return { databases, examples };
}

// ── The command line ────────────────────────────────────────────────────

/** The usage line. */
export const USAGE =
  "usage: bun scripts/gate.ts [--dry-run] [--list] [--only NAMES] [--session NAME] [--log-dir DIR]";

/** The gate's command line, read. */
export interface GateArgs {
  /** Print the plan and run nothing. */
  dryRun: boolean;
  /** Print the checks and run nothing. */
  list: boolean;
  /** Names and `*`-ended prefixes of the checks to run; every check when empty. */
  only: string[];
  /** The tickets' prefix. */
  session: string;
  /** Where the logs go, when named. */
  logDir: string | undefined;
}

/** Reads the command line, or returns why not. */
export function parseGateArgs(
  argv: readonly string[],
):
  { ok: true; args: GateArgs } | { ok: false; help: boolean; message: string } {
  let values: {
    "dry-run"?: boolean;
    list?: boolean;
    only?: string;
    session?: string;
    "log-dir"?: string;
    help?: boolean;
  };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        "dry-run": { type: "boolean" },
        list: { type: "boolean" },
        only: { type: "string" },
        session: { type: "string" },
        "log-dir": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, help: false, message: (error as Error).message };
  }
  if (values.help) return { ok: false, help: true, message: "" };
  const session = values.session ?? "gate";
  if (!/^[\w.-]+$/.test(session))
    return {
      ok: false,
      help: false,
      message: `--session takes letters, digits, ".", "_" and "-", not ${JSON.stringify(session)}`,
    };
  return {
    ok: true,
    args: {
      dryRun: values["dry-run"] === true,
      list: values.list === true,
      only: (values.only ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
      session,
      logDir:
        values["log-dir"] === undefined
          ? undefined
          : resolve(values["log-dir"]),
    },
  };
}

/** The CLI. */
export async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseGateArgs(argv);
  if (!parsed.ok) {
    if (parsed.help) {
      console.log(USAGE);
      return 0;
    }
    console.error(`gate: ${parsed.message}\n${USAGE}`);
    return 2;
  }
  const { args } = parsed;
  const tree = treeId(ROOT);
  const base = resolve(ROOT, "..", "_scratch", "bunnery", "gate");
  const logDir = args.logDir ?? join(base, tree.slice(0, 8));
  let checks = gateChecks(ROOT, join(base, "matrix"));
  if (args.only.length > 0) {
    checks = checks.filter((check) => matches(check.name, args.only));
    if (checks.length === 0) {
      console.error(
        `gate: --only ${args.only.join(",")} names no check (see --list)`,
      );
      return 2;
    }
  }
  const problems = planErrors(checks, gateChecks(ROOT, join(base, "matrix")));
  if (problems.length > 0) {
    console.error(
      `gate: the plan cannot run:\n${problems.map((line) => `  ${line}`).join("\n")}`,
    );
    return 2;
  }
  if (args.list) {
    for (const check of checks)
      console.log(
        `${check.name.padEnd(28)} ${check.kind.padEnd(9)} ${check.cwd}`,
      );
    return 0;
  }
  if (args.dryRun) {
    console.log(
      `gate: tree ${tree.slice(0, 8)}, ${checks.length} checks, logs in ${logDir}`,
    );
    for (const dir of nestedLockProjects(ROOT))
      console.log(
        `${"install".padEnd(9)} ${dir.padEnd(28)} ${"(direct, first)".padEnd(40)} cd ${dir} && ${NESTED_INSTALL.join(" ")}`,
      );
    for (const check of checks) {
      const ticket =
        check.kind === "light"
          ? "(direct)"
          : ticketFor(args.session, check.name, tree);
      const steps = [
        ...(check.prepare ? [check.prepare.join(" ")] : []),
        check.command.join(" "),
      ];
      console.log(
        `${check.kind.padEnd(9)} ${check.name.padEnd(28)} ${ticket.padEnd(40)} cd ${check.cwd} && ${steps.join(" && ")}${check.after ? `  [after ${check.after.join(", ")}]` : ""}`,
      );
    }
    return 0;
  }
  if (!existsSync(WRAPPER)) {
    console.error(
      `gate: no heavy-run wrapper at ${WRAPPER}; install it with: bun scripts/install-heavy-run.ts`,
    );
    return 2;
  }
  const printEnv = Bun.spawnSync({
    cmd: [process.execPath, "scripts/setup-databases.ts", "--print-env"],
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  const servers = serverEnvironments(parseExports(printEnv.stdout.toString()));
  console.log(
    `gate: tree ${tree.slice(0, 8)}, ${checks.length} checks, logs in ${logDir}`,
  );
  const started = performance.now();
  const installs = await installNested(ROOT, logDir, (line) =>
    console.log(line),
  );
  if (installs.length > 0) {
    for (const { dir, log } of installs)
      console.error(
        `gate: bun install --frozen-lockfile failed in ${dir}: ${log}`,
      );
    return 1;
  }
  const results = await runGate(checks, {
    root: ROOT,
    session: args.session,
    tree,
    logDir,
    wrapper: WRAPPER,
    history: HISTORY,
    servers,
    print: (line) => console.log(line),
  });
  const { table, tsv } = formatResults(results, ROOT);
  writeFileSync(join(logDir, "summary.tsv"), `${tsv}\n`);
  const failed = results.filter((result) => result.status.endsWith("FAIL"));
  console.log(
    `\n${table}\n\ngate: ${results.length} checks, ${failed.length} failed, ${Math.round((performance.now() - started) / 60_000)} min wall; the table is also in ${join(logDir, "summary.tsv")}`,
  );
  for (const result of failed)
    console.log(`  FAIL ${result.check.name}: ${result.log}`);
  return failed.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
