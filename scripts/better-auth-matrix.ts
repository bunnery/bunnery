#!/usr/bin/env bun
/**
 * The better-auth version matrix (`docs/plans/bun-auth/README.md` §12):
 * @bunnery/auth's checks against a better-auth other than the one the lockfile
 * pins, without touching the checkout. Shaped like `scripts/nest-matrix.ts`,
 * whose parsing, verdicts and resolution helpers it reuses.
 *
 * ```bash
 * bun scripts/better-auth-matrix.ts --prepare 1.7.8 1.8.0-beta.12   # copy, pin, install, assert
 * bun scripts/better-auth-matrix.ts --run 1.7.8                     # the checks, in that copy
 * bun scripts/better-auth-matrix.ts --dry-run --prepare 1.7.8 --run 1.7.8
 * bun scripts/better-auth-matrix.ts --list                          # the copies prepared so far
 * ```
 *
 * `--prepare` copies this checkout (no `node_modules`, `.git`, `dts`, `dist`)
 * to `<base>/<version>/`, pins `better-auth` and every `@better-auth/*`
 * package (first-party, released in lockstep) to the version in every
 * manifest that names one, widens their peer ranges for the install (a
 * prerelease is admitted by no plain range, and outside one the hoisted
 * linker nests duplicate copies: measured 2026-12-02, 2 better-auth and 9
 * `@better-auth/core` for `1.8.0-beta.12`) and puts the published ranges
 * back after it, so the tests read @bunnery/auth's real manifest, pins @bunnery/auth's
 * consumer-check consumer to it, runs `bun install`, and asserts the copy
 * resolves `@bunnery/*` from itself and exactly one `better-auth` and one
 * `@better-auth/core`, at the version. When @bunnery/auth has a `gen:client`
 * script (PR-A7), it then regenerates the `./client` tests' route map from
 * the column's better-auth, since the committed one is the lock's, and so
 * @bunnery/ui's sign-in pages' map when @bunnery/ui has `gen:client:auth`.
 * It installs, so it is not a heavy run.
 *
 * `--run` runs, in each copy, @bunnery/auth's suite, a bare `bun --check` in
 * @bunnery/auth, @bunnery/nest's `./auth` tests (the files in `packages/nest/__tests__`
 * that import @bunnery/auth or better-auth;
 * reported as skipped while the base has none), @bunnery/ui's
 * `__tests__/auth` (the sign-in pages; skipped on a base without them) and
 * @bunnery/auth's consumer-check, one line per check with what ran, and exits 1 on any
 * failure. It is a heavy run, consumer-check above all: through the wrapper,
 * in the background.
 *
 * The base is `<checkout>/../_scratch/bunnery/better-auth-matrix`, beside
 * the checkout (`--dir` or `BETTER_AUTH_MATRIX_DIR` override it), with no dot
 * segment, as the Nest matrix's.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import type {
  CheckResult,
  ConsumerResult,
  Judge,
  Manifest,
} from "./nest-matrix";
import {
  checkerEnv,
  dotSegments,
  exitStatus,
  findInstalledCopies,
  formatCheck,
  formatDuration,
  judgeBunTest,
  judgeCheck,
  OWN_PACKAGES,
  resolvePackage,
  stripAnsi,
  summariseConsumer,
  widenRange,
} from "./nest-matrix";

/** The checkout this script belongs to, and the one `--prepare` copies. */
export const REPO_ROOT = resolve(import.meta.dir, "..");

/** Whether `name` is one of better-auth's packages, which move in lockstep. */
export function isAuthPackage(name: string): boolean {
  return name === "better-auth" || name.startsWith("@better-auth/");
}

/** The packages whose resolution `--prepare` asserts, one installed copy each, at the column's version. */
export const AUTH_PACKAGES = ["better-auth", "@better-auth/core"] as const;

/** Names left out of the copy, at any depth. */
export const COPY_EXCLUDES = ["node_modules", ".git", "dts", "dist"] as const;

/** The marker file `--prepare` writes at the top of a copy. */
export const MARKER = "better-auth-matrix.json";

/** The directory in a copy that holds each check's full output. */
export const LOG_DIR = "matrix-logs";

/** @bunnery/nest's test directory, relative to the copy: its `./auth` tests live there (PR-A2). */
export const NEST_TESTS = join("packages", "nest", "__tests__");

/** @bunnery/ui's sign-in pages' tests, relative to the copy. */
export const UI_TESTS = join("packages", "ui", "__tests__", "auth");

/**
 * An import of @bunnery/auth or better-auth, or of @bunnery/nest's `./authFixtures`
 * (which builds the tests' `betterAuth()` instance).
 */
const AUTH_IMPORT =
  /\bfrom\s+["'](?:@bunnery\/auth|better-auth|@better-auth\/[^"'/]+|\.\/authFixtures)(?:\/[^"']*)?["']/;

/**
 * @bunnery/nest's test files that exercise better-auth: those whose source
 * imports @bunnery/auth, better-auth or `./authFixtures`, as `./__tests__/<file>`
 * paths for `bun test` in `packages/nest`, sorted. Empty on a base
 * without them (before PR-A2). A mention in a comment does not count.
 */
export function nestAuthTests(dir: string): string[] {
  const root = join(dir, NEST_TESTS);
  if (!existsSync(root)) return [];
  const files: string[] = [];
  for (const file of new Bun.Glob("**/*.test.{ts,tsx}").scanSync(root)) {
    if (AUTH_IMPORT.test(readFileSync(join(root, file), "utf8")))
      files.push(`./__tests__/${file.split(sep).join("/")}`);
  }
  return files.sort();
}

/** The checks `--run` performs, in order. */
export const CHECKS = ["suite", "check", "nest", "ui", "consumer"] as const;

/** One of {@link CHECKS}. */
export type CheckName = (typeof CHECKS)[number];

/** What the command line asked for. */
export interface MatrixArgs {
  /** Versions to prepare, in order. */
  prepare: string[];
  /** Versions to run the checks on, in order (after any `prepare`). */
  run: string[];
  /** The base directory from `--dir`, if given (else the environment or the default). */
  dir?: string;
  /** `--dry-run`: print the plan, change nothing. */
  dryRun: boolean;
  /** `--list`: print the copies prepared under the base. */
  list: boolean;
  /** `--fresh`: delete a copy before preparing it again. */
  fresh: boolean;
  /** `--only a,b`: the subset of {@link CHECKS} to run; all by default. */
  only: CheckName[];
  /** `--help`. */
  help: boolean;
}

/** {@link parseArgs}' answer: the arguments, or why they are unusable. */
export type ParsedArgs =
  { ok: true; args: MatrixArgs } | { ok: false; error: string };

/** A version a matrix directory can be named after: exact (a prerelease too), no range or tag. */
const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;

/** The refusal for a value that is not an exact version. */
function notAVersion(value: string): { ok: false; error: string } {
  return {
    ok: false,
    error: `${value}: an exact version (1.7.0, 1.8.0-beta.12), not a range or tag`,
  };
}

/** Parses the command line (`process.argv.slice(2)`). */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const args: MatrixArgs = {
    prepare: [],
    run: [],
    dryRun: false,
    list: false,
    fresh: false,
    only: [...CHECKS],
    help: false,
  };
  let target: string[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [name, inline] =
      arg.startsWith("--") && arg.includes("=")
        ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]
        : [arg, undefined];
    const value = (): string | undefined => inline ?? argv[++i];
    switch (name) {
      case "--prepare":
      case "--run":
        target = name === "--prepare" ? args.prepare : args.run;
        if (inline === undefined) continue;
        if (!VERSION.test(inline)) return notAVersion(inline);
        target.push(inline);
        continue;
      case "--dir": {
        const dir = value();
        if (!dir || dir.startsWith("--"))
          return { ok: false, error: "--dir needs a directory" };
        args.dir = dir;
        break;
      }
      case "--only": {
        const list = value();
        if (!list) return { ok: false, error: "--only needs a list of checks" };
        const names = list
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const unknown = names.filter(
          (n) => !(CHECKS as readonly string[]).includes(n),
        );
        if (unknown.length > 0 || names.length === 0)
          return {
            ok: false,
            error: `--only takes ${CHECKS.join(", ")}; got ${list}`,
          };
        args.only = names as CheckName[];
        break;
      }
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--list":
        args.list = true;
        break;
      case "--fresh":
        args.fresh = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-"))
          return { ok: false, error: `unknown option ${arg}` };
        if (!target)
          return {
            ok: false,
            error: `${arg}: a version must follow --prepare or --run`,
          };
        if (!VERSION.test(arg)) return notAVersion(arg);
        target.push(arg);
        continue;
    }
    // Any option other than --prepare/--run ends a version list.
    target = undefined;
  }
  for (const [flag, list] of [
    ["--prepare", args.prepare],
    ["--run", args.run],
  ] as const) {
    if (
      argv.some((a) => a === flag || a.startsWith(`${flag}=`)) &&
      list.length === 0
    )
      return { ok: false, error: `${flag} needs at least one version` };
  }
  if (!args.help && !args.list && args.prepare.length + args.run.length === 0)
    return {
      ok: false,
      error: "nothing to do: give --prepare, --run or --list",
    };
  return { ok: true, args };
}

/** The usage text `--help` prints. */
export const USAGE = `usage: bun scripts/better-auth-matrix.ts [--prepare <version…>] [--run <version…>]
                                       [--dir <base>] [--only ${CHECKS.join(",")}]
                                       [--fresh] [--dry-run] [--list] [--help]

  --prepare <v…>  copy the checkout to <base>/<v>/, pin better-auth and
                  @better-auth/* to <v>, widen their peers for the install,
                  assert resolution, regenerate bun-auth's client test map
  --run <v…>      in each copy: bun-auth \`bun run test\`, \`bun --check\` in
                  bun-auth, bun-nest's ./auth tests (when the base has them),
                  consumer-check packages/auth (--work <base>/cc-<v>)
  --dir <base>    where the copies live (or BETTER_AUTH_MATRIX_DIR); default
                  <checkout>/../_scratch/bunnery/better-auth-matrix. No
                  segment may start with "."
  --only <list>   run a subset of the checks
  --fresh         delete a copy before preparing it
  --dry-run       print what would happen, change nothing
  --list          print the copies prepared under the base

Prepare directly (it installs). Run through the heavy-run wrapper:
  HEAVY_TICKET=<session>-better-auth-matrix /tmp/claude-1000/bunnery-heavy-run.sh \\
    nice -n 10 timeout 1800 bun scripts/better-auth-matrix.ts --run 1.7.8 > <log> 2>&1

Several versions in one --run run in turn.

Exit: 0 every check passed, 1 a check or assertion failed, 2 bad usage.`;

/**
 * The base directory: `--dir`, else `BETTER_AUTH_MATRIX_DIR`, else
 * `<checkout>/../_scratch/bunnery/better-auth-matrix`, beside the checkout.
 */
export function baseDir(
  dir: string | undefined,
  env: Record<string, string | undefined> = process.env,
  /** The checkout the default sits beside. Defaults to this repository. */
  root: string = REPO_ROOT,
): string {
  return resolve(
    dir ??
      env.BETTER_AUTH_MATRIX_DIR ??
      join(root, "..", "_scratch", "bunnery", "better-auth-matrix"),
  );
}

/** The copy for `version` under `base`; throws when the path has a dot segment. */
export function matrixDir(base: string, version: string): string {
  if (!VERSION.test(version))
    throw new Error(`${version}: an exact version, not a range or tag`);
  const dir = resolve(base, version);
  const dots = dotSegments(dir);
  if (dots.length > 0)
    throw new Error(
      `${dir}: has the dot segment(s) ${dots.join(", ")}; some tools refuse files under one ` +
        `(Express's send, snap Docker). Choose another --dir or BETTER_AUTH_MATRIX_DIR.`,
    );
  return dir;
}

/** The catalogs of a manifest's `workspaces`, each with the label a change line uses. */
function catalogsOf(manifest: Manifest): [string, Record<string, string>][] {
  const ws = manifest.workspaces;
  if (!ws || Array.isArray(ws)) return [];
  return [
    ...(ws.catalog
      ? [["workspaces.catalog", ws.catalog] as [string, Record<string, string>]]
      : []),
    ...Object.entries(ws.catalogs ?? {}).map(
      ([name, c]) =>
        [`workspaces.catalogs.${name}`, c] as [string, Record<string, string>],
    ),
  ];
}

/** {@link rewriteManifest}'s answer. */
export interface Rewrite {
  /** The manifest with the changes applied (a new object; the input is untouched). */
  manifest: Manifest;
  /** One line per change, `devDependencies better-auth: 1.7.27 -> 1.7.0`. */
  changes: string[];
}

/**
 * Pins `better-auth` and every `@better-auth/*` in `dependencies`,
 * `devDependencies` and the workspace catalogs to exactly `version`, and
 * widens their peer ranges that do not admit it (for the install only:
 * {@link restorePeers} puts them back). Pure: answers a new manifest and
 * the list of changes.
 */
export function rewriteManifest(manifest: Manifest, version: string): Rewrite {
  const out: Manifest = structuredClone(manifest);
  const changes: string[] = [];
  const pin = (label: string, deps: Record<string, string> | undefined) => {
    for (const [name, range] of Object.entries(deps ?? {})) {
      if (!isAuthPackage(name) || range === version) continue;
      deps![name] = version;
      changes.push(`${label} ${name}: ${range} -> ${version}`);
    }
  };
  pin("dependencies", out.dependencies);
  pin("devDependencies", out.devDependencies);
  for (const [label, catalog] of catalogsOf(out)) pin(label, catalog);
  for (const [name, range] of Object.entries(out.peerDependencies ?? {})) {
    if (!isAuthPackage(name)) continue;
    const wider = widenRange(range, version);
    if (wider === range) continue;
    out.peerDependencies![name] = wider;
    changes.push(
      `peerDependencies ${name}: ${range} -> ${wider} (for the install)`,
    );
  }
  return { manifest: out, changes };
}

/**
 * `rewritten` with `original`'s peer ranges: what `--prepare` writes back
 * after the install, so the copy's tests and its consumer-check read the
 * ranges @bunnery/auth publishes. Pure.
 */
export function restorePeers(
  rewritten: Manifest,
  original: Manifest,
): Manifest {
  const out: Manifest = structuredClone(rewritten);
  if (original.peerDependencies === undefined) delete out.peerDependencies;
  else out.peerDependencies = structuredClone(original.peerDependencies);
  return out;
}

/** True when a manifest names a better-auth package anywhere it installs from or declares. */
export function hasAuthDependency(manifest: Manifest): boolean {
  return [
    manifest.dependencies,
    manifest.devDependencies,
    manifest.peerDependencies,
    ...catalogsOf(manifest).map(([, c]) => c),
  ].some((deps) => deps !== undefined && Object.keys(deps).some(isAuthPackage));
}

/**
 * The `package.json` files under `root` (relative paths) that name a
 * better-auth package, skipping `node_modules`, dot directories, `docs/`
 * (frozen evidence) and the matrix's logs.
 */
export function findAuthManifests(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith("."))
          continue;
        if (dir === root && (entry.name === "docs" || entry.name === LOG_DIR))
          continue;
        walk(path);
      } else if (entry.name === "package.json") {
        const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
        if (hasAuthDependency(manifest)) found.push(relative(root, path));
      }
    }
  };
  walk(root);
  return found.sort();
}

/**
 * Pins a `consumer-check.json`'s better-auth `consumerDependencies` to
 * `version` (and adds `better-auth` when absent), so the consumer installs
 * the column's better-auth rather than the lock's.
 */
export function pinConsumerCheck(
  config: Record<string, unknown>,
  version: string,
): Record<string, unknown> {
  const listed = Array.isArray(config.consumerDependencies)
    ? (config.consumerDependencies as string[])
    : [];
  const nameOf = (dependency: string) =>
    dependency.slice(0, dependency.lastIndexOf("@")) || dependency;
  const auth = listed.map(nameOf).filter(isAuthPackage);
  if (!auth.includes("better-auth")) auth.unshift("better-auth");
  return {
    ...config,
    consumerDependencies: [
      ...listed.filter((d) => !isAuthPackage(nameOf(d))),
      ...auth.map((name) => `${name}@${version}`),
    ],
  };
}

/** Directories (relative to a copy) from which the better-auth packages must resolve at the version. */
export function authConsumers(root: string): string[] {
  return findAuthManifests(root)
    .map((rel) => dirname(rel))
    .filter((dir) => dir !== ".");
}

// ---------------------------------------------------------------- side effects

/** What `--prepare` records at the top of a copy. */
export interface MarkerData {
  /** The better-auth version the copy is pinned to. */
  version: string;
  /** "preparing" until every assertion passed, then "prepared". */
  state: "preparing" | "prepared";
  /** The checkout it was copied from. */
  source: string;
  /** That checkout's HEAD, with `-dirty` when it had uncommitted changes. */
  commit: string;
  /** When the copy was (last) prepared, ISO 8601. */
  at: string;
  /** The Bun that installed it. */
  bun: string;
}

/** Reads a copy's marker; null when there is none. */
export function readMarker(dir: string): MarkerData | null {
  const path = join(dir, MARKER);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as MarkerData;
}

/** The last lines of an output, for a failure with no better explanation. */
function tail(output: string, n = 5): string[] {
  return stripAnsi(output).trim().split("\n").slice(-n);
}

/** Runs a command to completion, its output captured to `log`; answers the exit code and the output. */
function runLogged(
  cmd: string[],
  cwd: string,
  log: string,
  env: Record<string, string | undefined> = process.env,
): { exitCode: number; output: string; ms: number } {
  mkdirSync(dirname(log), { recursive: true });
  const fd = openSync(log, "w");
  const started = performance.now();
  try {
    const result = Bun.spawnSync({
      cmd,
      cwd,
      env,
      stdin: "ignore",
      stdout: fd,
      stderr: fd,
    });
    return {
      exitCode: result.exitCode ?? 1,
      output: readFileSync(log, "utf8"),
      ms: performance.now() - started,
    };
  } finally {
    closeSync(fd);
  }
}

/** The checkout's HEAD, `-dirty` when it has uncommitted changes, or "unknown". */
function sourceCommit(): string {
  const head = Bun.spawnSync({
    cmd: ["git", "rev-parse", "--short=12", "HEAD"],
    cwd: REPO_ROOT,
  });
  if (head.exitCode !== 0) return "unknown";
  const dirty = Bun.spawnSync({
    cmd: ["git", "status", "--porcelain"],
    cwd: REPO_ROOT,
  });
  return `${head.stdout.toString().trim()}${dirty.stdout.toString().trim() ? "-dirty" : ""}`;
}

/** The rsync command that makes or refreshes a copy. */
export function rsyncCommand(source: string, dest: string): string[] {
  return [
    "rsync",
    "-a",
    "--delete",
    ...COPY_EXCLUDES.map((e) => `--exclude=${e}`),
    `--exclude=/${MARKER}`,
    `--exclude=/${LOG_DIR}`,
    `${source}/`,
    `${dest}/`,
  ];
}

/** @bunnery/auth's `consumer-check.json`, relative to a copy. */
const CONSUMER_CHECK = join("packages", "auth", "consumer-check.json");

/** Whether the copy's @bunnery/auth regenerates a client route map (`gen:client`, PR-A7). */
export function hasGenClient(dir: string): boolean {
  const manifest = JSON.parse(
    readFileSync(join(dir, "packages", "auth", "package.json"), "utf8"),
  ) as Manifest & { scripts?: Record<string, string> };
  return typeof manifest.scripts?.["gen:client"] === "string";
}

/**
 * Whether the copy's @bunnery/ui regenerates its sign-in pages' route map
 * on its own (`gen:client:auth`), which `gen:client` also runs with the
 * jobs and security maps, whose documents do not depend on better-auth.
 */
export function hasUiGenClient(dir: string): boolean {
  const path = join(dir, "packages", "ui", "package.json");
  if (!existsSync(path)) return false;
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest & {
    scripts?: Record<string, string>;
  };
  return typeof manifest.scripts?.["gen:client:auth"] === "string";
}

/** Prepares one copy; answers its assertion results. Throws on a setup failure. */
function prepare(version: string, base: string, fresh: boolean): CheckResult[] {
  const dir = matrixDir(base, version);
  if (dir === REPO_ROOT || dir.startsWith(`${REPO_ROOT}${sep}`))
    throw new Error(`${dir}: inside the checkout it copies`);
  if (existsSync(dir) && readdirSync(dir).length > 0 && !readMarker(dir))
    throw new Error(
      `${dir}: exists, is not empty and has no ${MARKER}; not a matrix copy, refusing to rsync --delete into it`,
    );
  if (fresh && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  const marker: MarkerData = {
    version,
    state: "preparing",
    source: REPO_ROOT,
    commit: sourceCommit(),
    at: new Date().toISOString(),
    bun: Bun.version,
  };
  writeFileSync(join(dir, MARKER), `${JSON.stringify(marker, null, 2)}\n`);
  console.log(`prepare ${version}: ${REPO_ROOT} (${marker.commit}) -> ${dir}`);
  const rsync = runLogged(
    rsyncCommand(REPO_ROOT, dir),
    REPO_ROOT,
    join(dir, LOG_DIR, "rsync.log"),
  );
  if (rsync.exitCode !== 0)
    throw new Error(
      `rsync exited ${rsync.exitCode}:\n${tail(rsync.output, 20).join("\n")}`,
    );

  const rewritten: [string, Manifest, Manifest][] = [];
  for (const rel of findAuthManifests(dir)) {
    const path = join(dir, rel);
    const original = JSON.parse(readFileSync(path, "utf8")) as Manifest;
    const { manifest, changes } = rewriteManifest(original, version);
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    rewritten.push([path, manifest, original]);
    for (const c of changes) console.log(`  ${rel}: ${c}`);
  }
  const cc = pinConsumerCheck(
    JSON.parse(readFileSync(join(dir, CONSUMER_CHECK), "utf8")) as Record<
      string,
      unknown
    >,
    version,
  );
  writeFileSync(join(dir, CONSUMER_CHECK), `${JSON.stringify(cc, null, 2)}\n`);
  console.log(
    `  ${CONSUMER_CHECK}: consumerDependencies ${(cc.consumerDependencies as string[]).filter((d) => d.includes("better-auth")).join(", ")}`,
  );

  const install = runLogged(
    [process.execPath, "install"],
    dir,
    join(dir, LOG_DIR, "install.log"),
  );
  if (install.exitCode !== 0)
    throw new Error(
      `bun install in ${dir} exited ${install.exitCode}:\n${tail(install.output, 20).join("\n")}`,
    );
  console.log(
    `  bun install: ok (${formatDuration(install.ms)}), log ${join(dir, LOG_DIR, "install.log")}`,
  );
  for (const [path, manifest, original] of rewritten)
    writeFileSync(
      path,
      `${JSON.stringify(restorePeers(manifest, original), null, 2)}\n`,
    );

  const results = assertResolution(version, dir);
  if (results.every((r) => r.ok) && hasGenClient(dir)) {
    const gen = runLogged(
      [process.execPath, "run", "gen:client"],
      join(dir, "packages", "auth"),
      join(dir, LOG_DIR, "gen-client.log"),
    );
    results.push({
      version,
      label: "bun-auth gen:client",
      ok: gen.exitCode === 0,
      detail:
        gen.exitCode === 0
          ? "the ./client tests' route map regenerated from this better-auth"
          : `exit ${gen.exitCode}`,
      problems: gen.exitCode === 0 ? [] : tail(gen.output),
      ms: gen.ms,
      log: join(dir, LOG_DIR, "gen-client.log"),
    });
  }
  if (results.every((r) => r.ok) && hasUiGenClient(dir)) {
    const log = join(dir, LOG_DIR, "gen-client-ui.log");
    const gen = runLogged(
      [process.execPath, "run", "gen:client:auth"],
      join(dir, "packages", "ui"),
      log,
    );
    results.push({
      version,
      label: "bun-ui gen:client:auth",
      ok: gen.exitCode === 0,
      detail:
        gen.exitCode === 0
          ? "the sign-in pages' route map regenerated from this better-auth"
          : `exit ${gen.exitCode}`,
      problems: gen.exitCode === 0 ? [] : tail(gen.output),
      ms: gen.ms,
      log,
    });
  }
  if (results.every((r) => r.ok)) {
    writeFileSync(
      join(dir, MARKER),
      `${JSON.stringify({ ...marker, state: "prepared" }, null, 2)}\n`,
    );
  }
  return results;
}

/** The resolution assertions on a prepared copy, as check results. */
export function assertResolution(version: string, dir: string): CheckResult[] {
  const own = OWN_PACKAGES.map((name) => ({
    name,
    r: resolvePackage(name, dir),
  }));
  const outside = own.filter(
    ({ r }) => !r || !r.path.startsWith(`${dir}${sep}`),
  );
  const results: CheckResult[] = [
    {
      version,
      label: "@bunnery/* resolve",
      ok: outside.length === 0,
      detail: `${own.length - outside.length} of ${own.length} resolve inside the copy`,
      problems: outside.map(
        ({ name, r }) => `${name} -> ${r?.path ?? "unresolved"}`,
      ),
    },
  ];

  const problems: string[] = [];
  const consumers = authConsumers(dir);
  let resolved = 0;
  let wanted = 0;
  for (const from of consumers) {
    for (const name of AUTH_PACKAGES) {
      wanted++;
      const r = resolvePackage(name, join(dir, from));
      if (!r) problems.push(`${name} unresolved from ${from}`);
      else if (r.version !== version)
        problems.push(`${name} from ${from} is ${r.version}, not ${version}`);
      else if (!r.path.startsWith(`${dir}${sep}`))
        problems.push(
          `${name} from ${from} resolves outside the copy: ${r.path}`,
        );
      else resolved++;
    }
  }
  const installed: string[] = [];
  for (const name of AUTH_PACKAGES) {
    const copies = findInstalledCopies(dir, name);
    installed.push(`${copies.length} ${name}`);
    if (copies.length !== 1)
      problems.push(`installed ${name} copies: ${copies.join(", ") || "none"}`);
  }
  if (consumers.length === 0)
    problems.push("no manifest in the copy names better-auth");
  results.push({
    version,
    label: "better-auth resolve",
    ok: problems.length === 0,
    detail: `${resolved} of ${wanted} resolutions at ${version} from ${consumers.join(", ") || "nothing"}; ${installed.join(", ")} installed`,
    problems,
  });
  return results;
}

/** What `--run` executes for each check. */
export interface CheckPlan {
  /** Which check. */
  name: CheckName;
  /** The label printed for it. */
  label: string;
  /** The command, `bun` first; empty when the check is skipped. */
  cmd: string[];
  /** Its working directory, relative to the copy. */
  cwd: string;
  /** Whether to drop `AGENT`, `CLAUDECODE` and `REPL_ID` from its environment. */
  checkerEnv: boolean;
  /** Why it does not run on this copy, when it does not. */
  skip?: string;
}

/**
 * consumer-check's work directory for the copy at `dir`: `<base>/cc-<version>`,
 * beside the copy, never inside it, so the consumer's TypeScript cannot walk
 * up into the copy's `node_modules`.
 */
export function consumerWorkDir(dir: string): string {
  return join(dirname(dir), `cc-${basename(dir)}`);
}

/** The checks for the copy at `dir`, in {@link CHECKS} order, filtered by `only`. */
export function checkPlans(
  dir: string,
  only: readonly CheckName[] = CHECKS,
  bun = process.execPath,
): CheckPlan[] {
  const nestTests = nestAuthTests(dir);
  const uiTests = existsSync(join(dir, UI_TESTS));
  const all: CheckPlan[] = [
    {
      name: "suite",
      label: "bun-auth suite",
      cmd: [bun, "run", "test"],
      cwd: "packages/auth",
      checkerEnv: false,
    },
    {
      name: "check",
      label: "bun-auth bun --check",
      cmd: [bun, "--check"],
      cwd: "packages/auth",
      checkerEnv: true,
    },
    {
      name: "nest",
      label: "bun-nest ./auth tests",
      cmd: nestTests.length > 0 ? [bun, "test", "--check", ...nestTests] : [],
      cwd: "packages/nest",
      checkerEnv: false,
      ...(nestTests.length > 0
        ? {}
        : {
            skip: `no test in ${NEST_TESTS} imports bun-auth or better-auth on this base (PR-A2)`,
          }),
    },
    {
      name: "ui",
      label: "bun-ui ./auth tests",
      cmd: uiTests
        ? [bun, "test", "--check", "--parallel", "./__tests__/auth"]
        : [],
      cwd: "packages/ui",
      checkerEnv: false,
      ...(uiTests
        ? {}
        : { skip: `no ${UI_TESTS} on this base (the sign-in pages)` }),
    },
    {
      name: "consumer",
      label: "consumer-check bun-auth",
      cmd: [
        bun,
        "scripts/consumer-check.ts",
        "packages/auth",
        "--work",
        consumerWorkDir(dir),
        "--save",
        join(dir, LOG_DIR, "consumer-check.json"),
      ],
      cwd: ".",
      checkerEnv: false,
    },
  ];
  return all.filter((p) => only.includes(p.name));
}

/** The better-auth versions installed in consumer-check's consumers under `work`. */
export function consumerAuthVersions(work: string): string[] {
  if (!existsSync(work)) return [];
  return readdirSync(work)
    .filter((c) => c === "consumer" || c.startsWith("consumer-peers"))
    .map((c) => join(work, c, "node_modules", "better-auth", "package.json"))
    .filter((p) => existsSync(p))
    .map(
      (p) =>
        (JSON.parse(readFileSync(p, "utf8")) as { version: string }).version,
    );
}

/** Judges consumer-check from its saved result and the better-auth its consumers installed. */
export function judgeConsumer(
  exitCode: number,
  output: string,
  result: ConsumerResult | null,
  installed: readonly string[],
  version: string,
): Pick<CheckResult, "ok" | "detail" | "problems"> {
  if (!result)
    return {
      ok: false,
      detail: `no result saved (exit ${exitCode})`,
      problems: tail(output),
    };
  const s = summariseConsumer(result);
  const problems = [...s.failures];
  if (installed.length === 0)
    problems.push("no consumer has better-auth installed");
  for (const v of new Set(installed))
    if (v !== version)
      problems.push(`a consumer installed better-auth ${v}, not ${version}`);
  if (exitCode !== 0) problems.push(`exit ${exitCode}`, ...tail(output));
  return {
    ok: exitCode === 0 && problems.length === 0 && s.cells > 0,
    detail:
      `${s.ok}/${s.cells} cells OK, ${s.runtimeOk}/${s.runtime} runtime imports ok, ${s.leaks} leaks; ` +
      `TypeScript ${result.typescript}, consumers on better-auth ${[...new Set(installed)].join("/") || "none"}`,
    problems,
  };
}

/** The judge for a check other than consumer-check. */
const JUDGES: Record<Exclude<CheckName, "consumer">, Judge> = {
  suite: judgeBunTest,
  check: judgeCheck,
  nest: judgeBunTest,
  ui: judgeBunTest,
};

/** Runs the checks in one prepared copy, printing each line as it finishes. */
function runChecks(
  version: string,
  base: string,
  only: readonly CheckName[],
): CheckResult[] {
  const dir = matrixDir(base, version);
  const marker = readMarker(dir);
  if (!marker || marker.state !== "prepared" || marker.version !== version) {
    const why = !marker
      ? "not prepared"
      : marker.version !== version
        ? `prepared for ${marker.version}`
        : "its prepare did not finish";
    return [
      {
        version,
        label: "copy",
        ok: false,
        detail: `${dir}: ${why}; run --prepare ${version} first`,
        problems: [],
      },
    ];
  }
  console.log(
    `run ${version}: ${dir} (prepared ${marker.at} from ${marker.commit}, Bun ${Bun.version})`,
  );
  const results: CheckResult[] = assertResolution(version, dir);
  for (const r of results) console.log(formatCheck(r));

  for (const plan of checkPlans(dir, only)) {
    if (plan.skip !== undefined) {
      const skipped: CheckResult = {
        version,
        label: plan.label,
        ok: true,
        detail: `skipped: ${plan.skip}`,
        problems: [],
      };
      console.log(formatCheck(skipped));
      results.push(skipped);
      continue;
    }
    const log = join(dir, LOG_DIR, `${plan.name}.log`);
    const run = runLogged(
      plan.cmd,
      join(dir, plan.cwd),
      log,
      plan.checkerEnv ? checkerEnv() : process.env,
    );
    let verdict: Pick<CheckResult, "ok" | "detail" | "problems">;
    if (plan.name === "consumer") {
      const saved = join(dir, LOG_DIR, "consumer-check.json");
      verdict = judgeConsumer(
        run.exitCode,
        run.output,
        existsSync(saved)
          ? (JSON.parse(readFileSync(saved, "utf8")) as ConsumerResult)
          : null,
        consumerAuthVersions(consumerWorkDir(dir)),
        version,
      );
    } else verdict = JUDGES[plan.name](run.exitCode, run.output);
    const result: CheckResult = {
      version,
      label: plan.label,
      ...verdict,
      ms: run.ms,
      log,
    };
    console.log(formatCheck(result));
    results.push(result);
  }
  return results;
}

/** The closing summary: one line per version, then the total. */
export function formatSummary(results: readonly CheckResult[]): string {
  const versions = [...new Set(results.map((r) => r.version))];
  const lines = ["", "better-auth-matrix summary"];
  for (const v of versions) {
    const mine = results.filter((r) => r.version === v);
    const failed = mine.filter((r) => !r.ok);
    lines.push(
      `  ${v.padEnd(14)} ${mine.length - failed.length} of ${mine.length} checks passed${
        failed.length ? `; FAIL: ${failed.map((r) => r.label).join(", ")}` : ""
      }`,
    );
  }
  const failed = results.filter((r) => !r.ok).length;
  lines.push(
    `${versions.length} version(s), ${results.length - failed} of ${results.length} checks passed` +
      ` -> exit ${exitStatus(results)}`,
  );
  return lines.join("\n");
}

/** Prints what `--prepare` and `--run` would do. */
function dryRun(args: MatrixArgs, base: string): void {
  for (const version of args.prepare) {
    const dir = matrixDir(base, version);
    console.log(`prepare ${version}:`);
    console.log(
      `  ${args.fresh ? `delete ${dir}, then ` : ""}${rsyncCommand(REPO_ROOT, dir).join(" ")}`,
    );
    for (const rel of findAuthManifests(REPO_ROOT)) {
      const { changes } = rewriteManifest(
        JSON.parse(readFileSync(join(REPO_ROOT, rel), "utf8")) as Manifest,
        version,
      );
      for (const c of changes) console.log(`  ${rel}: ${c}`);
    }
    const cc = pinConsumerCheck(
      JSON.parse(
        readFileSync(join(REPO_ROOT, CONSUMER_CHECK), "utf8"),
      ) as Record<string, unknown>,
      version,
    );
    console.log(
      `  ${CONSUMER_CHECK}: consumerDependencies ${(cc.consumerDependencies as string[]).filter((d) => d.includes("better-auth")).join(", ")}`,
    );
    console.log(`  (cd ${dir} && bun install)`);
    console.log(`  assert: ${OWN_PACKAGES.join(", ")} resolve inside ${dir}`);
    console.log(
      `  assert: ${AUTH_PACKAGES.join(", ")} at ${version} from ${authConsumers(REPO_ROOT).join(", ")}; one copy of each installed`,
    );
    if (hasGenClient(REPO_ROOT))
      console.log(
        `  (cd ${join(dir, "packages", "auth")} && bun run gen:client)`,
      );
    if (hasUiGenClient(REPO_ROOT))
      console.log(
        `  (cd ${join(dir, "packages", "ui")} && bun run gen:client:auth)`,
      );
  }
  for (const version of args.run) {
    const dir = matrixDir(base, version);
    console.log(`run ${version}:`);
    for (const p of checkPlans(dir, args.only)) {
      if (p.skip !== undefined) {
        console.log(`  ${p.label}: skipped, ${p.skip}`);
        continue;
      }
      const env = p.checkerEnv ? "env -u AGENT -u CLAUDECODE -u REPL_ID " : "";
      console.log(
        `  (cd ${join(dir, p.cwd)} && ${env}${p.cmd.map((c) => (c === process.execPath ? "bun" : c)).join(" ")})`,
      );
    }
  }
}

/** Prints the copies under the base. */
function list(base: string): void {
  if (!existsSync(base)) {
    console.log(`${base}: no copies`);
    return;
  }
  const rows = readdirSync(base)
    .map((v) => ({ v, m: readMarker(join(base, v)) }))
    .filter((x): x is { v: string; m: MarkerData } => x.m !== null);
  if (rows.length === 0) console.log(`${base}: no copies`);
  for (const { v, m } of rows)
    console.log(
      `${v.padEnd(16)} ${m.state.padEnd(10)} ${m.commit.padEnd(20)} ${m.at}  ${join(base, v)}`,
    );
}

/** The command line; answers the exit status. */
export function main(argv: readonly string[]): number {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    console.error(`better-auth-matrix: ${parsed.error}\n\n${USAGE}`);
    return 2;
  }
  const { args } = parsed;
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const base = baseDir(args.dir);
  try {
    for (const v of [...args.prepare, ...args.run]) matrixDir(base, v);
  } catch (error) {
    console.error(`better-auth-matrix: ${(error as Error).message}`);
    return 2;
  }
  if (args.list) list(base);
  if (args.dryRun) {
    dryRun(args, base);
    return 0;
  }

  const results: CheckResult[] = [];
  for (const version of args.prepare) {
    try {
      const asserted = prepare(version, base, args.fresh);
      for (const r of asserted) console.log(formatCheck(r));
      results.push(...asserted);
    } catch (error) {
      const r: CheckResult = {
        version,
        label: "prepare",
        ok: false,
        detail: (error as Error).message,
        problems: [],
      };
      console.log(formatCheck(r));
      results.push(r);
    }
  }
  for (const version of args.run)
    results.push(...runChecks(version, base, args.only));
  if (results.length === 0) return 0; // --list alone
  console.log(formatSummary(results));
  return exitStatus(results);
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
