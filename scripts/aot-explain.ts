#!/usr/bin/env bun
/**
 * Records how much of each package's code Bun's AOT compiler runs at full
 * speed, from `bun check --aot --explain`, and reports what moved since.
 *
 * ```bash
 * bun scripts/aot-explain.ts                 # every entry; rewrites the baseline
 * bun scripts/aot-explain.ts common ui/jobs  # some entries, merged into it
 * bun scripts/aot-explain.ts encryption      # its root and request entries
 * bun scripts/aot-explain.ts --compare       # what moved; writes nothing
 * ```
 *
 * The entries are every package's `lib/index.ts`, @bunnery/ui's `lib/jobs`,
 * `lib/security` and `lib/docs`, and the request entries
 * ({@link REQUEST_ENTRIES}): the public subpaths that run on every request
 * an app serves through them (a middleware, a guard or interceptor, a
 * `Bun.serve` wrapper, the code that opens or seals each message) and that
 * `lib/index.ts` does not reach, so its check never sees them. Setup-only
 * subpaths (stores, schema, codegen, test kits, contracts, management APIs,
 * browser-only UIs) stay out. Each listed entry says why it is there, and
 * {@link checkRequestEntries} fails one that is no longer an `exports` entry
 * or that the root now reaches.
 *
 * For each entry it runs, in the package's directory,
 * `bun check --aot --explain <entry>` and
 * `bun check --aot --explain=json <entry>`, about 20 s and 3 cores each for
 * the large ones, so a run of several entries is a heavy job (the heavy-run
 * wrapper), with `AGENT`, `CLAUDECODE` and `REPL_ID` removed from the
 * checker's environment (they switch its output to a format for agents). It
 * keeps:
 *
 * - the share of property accesses at full speed, in our code and in
 *   packages (third-party code in `node_modules`), as Bun prints it;
 * - our code's warnings (a slow access in a loop or on every call), each with
 *   its place, cause and accesses, and its notes counted;
 * - places and accesses by cause (`outside-caller`, `changed-shape`, …);
 * - the `TS1000xx` build diagnostics in our code, by code, with their places;
 * - `bun --revision` and when it was recorded, since the counts change with
 *   Bun's canaries.
 *
 * "Our code" is everything Bun reads as source, so an entry's figure
 * includes the sibling packages it imports.
 *
 * Bun counts only the code an entry runs: what it does on import and what
 * that calls (a callback handed to `Bun.serve` included). An exported
 * function nothing calls on import is not counted, so an entry that only
 * exports functions (@bunnery/encryption's root, measured on
 * 1.5.0-canary.1+a3eb13914) prints no share at all, and a request entry's
 * figure is its import's work, not one request's. Bun's report then reads
 * "found no slow code" all the same (oven-sh/bun#51099).
 *
 * The baseline is `baselines/aot-explain.json`. A run with selectors merges
 * its entries into it and leaves the others as recorded, so each entry keeps
 * its own `bunRevision` and `recordedAt`. `--compare` reports each
 * figure that moved against it and always exits 0 once the runs completed:
 * the counts are information, not a gate. `--raw <dir>` keeps each run's
 * output there; `--from <dir>` reads such a directory instead of running.
 *
 * Exit: 0 done, 1 an entry's run did not complete, 2 bad usage.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import process from "node:process";

/** The repository root. */
export const ROOT = join(import.meta.dir, "..");

/** Where the baseline is written, relative to {@link ROOT}. */
export const BASELINE = "baselines/aot-explain.json";

/** One entry point checked. */
export interface ExplainEntry {
  /** The name it is reported under: `@bunnery/common`, `@bunnery/ui/jobs`. */
  label: string;
  /** The package's directory under `packages/`. */
  pkg: string;
  /** The entry file, relative to the package. */
  file: string;
}

/** A share of property accesses at full speed, as Bun prints it. */
export interface Share {
  /** The percentage Bun prints. */
  percent: number;
  /** Accesses at full speed. */
  fullSpeed: number;
  /** Accesses counted (those that need no fix left out). */
  total: number;
}

/** A warning in our code: a slow access in a loop or on every call. */
export interface ExplainWarning {
  /** `packages/<pkg>/<file>:<line>`. */
  where: string;
  /** Its cause class, `(unranked)` when Bun gives none. */
  cause: string;
  /** How often it runs: `in-loop` or `per-call`. */
  runs: string;
  /** The accesses it slows. */
  accesses: number;
}

/** Places and the accesses they slow, for one cause. */
export interface CauseCount {
  /** Places (warnings and notes) with this cause. */
  places: number;
  /** The accesses they slow. */
  accesses: number;
}

/** What one entry's runs recorded. */
export interface EntryRecord {
  /** The package's directory under `packages/`. */
  pkg: string;
  /** The entry file, relative to the package. */
  file: string;
  /**
   * When this entry was recorded (ISO 8601). A run with selectors leaves the
   * other entries' as they were, so entries of one file can differ.
   */
  recordedAt: string;
  /** `bun --revision` of the run. */
  bunRevision: string;
  /** The text run's exit status. */
  exit: number;
  /** Our code's share at full speed; `null` when Bun printed none. */
  ownCode: Share | null;
  /** Third-party code's share at full speed; `null` when Bun printed none. */
  packages: Share | null;
  /** Our code's warnings, in Bun's rank order. */
  warnings: ExplainWarning[];
  /** How many notes our code has (places that are slower, less often). */
  notes: number;
  /** Our code's places and accesses by cause, sorted by cause. */
  causes: Record<string, CauseCount>;
  /** Our code's `TS1000xx` diagnostics: code → places, sorted. */
  diagnostics: Record<string, string[]>;
}

/** The baseline file's shape. */
export interface ExplainBaseline {
  /** When it was last written (ISO 8601); each entry has its own. */
  recordedAt: string;
  /** `bun --revision` of the last write; each entry has its own. */
  bunRevision: string;
  /** Each entry's record, by label. */
  entries: Record<string, EntryRecord>;
}

/** A request entry: a public subpath, and why it is checked. */
export interface RequestEntry {
  /** The package's directory under `packages/`. */
  pkg: string;
  /** The `exports` key, without the leading `./`: `server`, `http`. */
  subpath: string;
  /** The entry file, relative to the package: the key's target. */
  file: string;
  /** What runs on every request, which is why it is checked. */
  why: string;
}

/**
 * The public subpaths checked beside the roots: each runs on every request
 * (or message) an app serves through it, and `lib/index.ts` does not reach
 * it. A new one goes here when it is such an entry; a setup-only subpath
 * does not. {@link checkRequestEntries} keeps the list true.
 */
export const REQUEST_ENTRIES: readonly RequestEntry[] = [
  {
    pkg: "common",
    subpath: "mtls",
    file: "lib/mtls/index.ts",
    why: "forwardedClientCertificate and requireClientCertificate: middleware on every request behind an mTLS proxy",
  },
  {
    pkg: "encryption",
    subpath: "client",
    file: "lib/client.ts",
    why: "encryptRoutes: seals each marked request a @bunnery/client sends and opens its reply",
  },
  {
    pkg: "encryption",
    subpath: "server",
    file: "lib/server/index.ts",
    why: "createDecryptor: opens every encrypted message and seals its reply",
  },
  {
    pkg: "signatures",
    subpath: "client",
    file: "lib/client/index.ts",
    why: "signRequests, dpop, withContentDigest: sign, prove or digest each request a @bunnery/client sends",
  },
  {
    pkg: "signatures",
    subpath: "server",
    file: "lib/server/index.ts",
    why: "verifyRequestSignature, verifyDpopProof, verifyClientAssertion: check every signed request, proof and assertion a server receives",
  },
  {
    pkg: "encryption",
    subpath: "http",
    file: "lib/http/index.ts",
    why: "encryptedRoute: opens each request, checks replay, encrypts every answer",
  },
  {
    pkg: "jobs",
    subpath: "api/contract",
    file: "lib/api/contract/index.ts",
    why: "connectJobsLive: reads, orders and dispatches every message of the live-events socket, plain or encrypted",
  },
  {
    pkg: "jobs",
    subpath: "gateway",
    file: "lib/gateway/index.ts",
    why: "createWorkerGateway: routes every executor dial and /healthz request, and carries each session's frames",
  },
  {
    pkg: "auth",
    subpath: "serve",
    file: "lib/serve/index.ts",
    why: "withAuth: puts the session on every request of a plain Bun.serve",
  },
  {
    pkg: "auth",
    subpath: "fields",
    file: "lib/fields/index.ts",
    why: "authFields: its validators and plugin check every sign-up and profile save",
  },
  {
    pkg: "cache",
    subpath: "http",
    file: "lib/http/index.ts",
    why: "cacheResponse and coalesceRequests: middleware on every cached route",
  },
  {
    pkg: "cache",
    subpath: "throttle",
    file: "lib/throttle/index.ts",
    why: "cacheThrottleStore: counts every throttled request",
  },
  {
    pkg: "security",
    subpath: "serve",
    file: "lib/serve/index.ts",
    why: "withSecurity: decides every request of a plain Bun.serve",
  },
  {
    pkg: "security",
    subpath: "http",
    file: "lib/http/index.ts",
    why: "securityMiddleware, csrf, securityHeaders: middleware on every request",
  },
  {
    pkg: "i18n",
    subpath: "http",
    file: "lib/http/index.ts",
    why: "i18nMiddleware: chooses every request's language; translateProblems on every error answer",
  },
  {
    pkg: "security",
    subpath: "partners",
    file: "lib/partners/index.ts",
    why: "partnerVerification().requests(): checks every partner call (token, client, address, binding, signature)",
  },
  {
    pkg: "nest",
    subpath: "auth",
    file: "lib/auth/index.ts",
    why: "AuthGuard: reads the session on every guarded Nest request",
  },
  {
    pkg: "nest",
    subpath: "cache",
    file: "lib/cache/index.ts",
    why: "the cache interceptor on every cached Nest route",
  },
  {
    pkg: "nest",
    subpath: "encryption",
    file: "lib/encryption/index.ts",
    why: "the @Encrypted() guard around encryptedRoute on every encrypted Nest route",
  },
  {
    pkg: "nest",
    subpath: "mtls",
    file: "lib/mtls/index.ts",
    why: "ClientCertificateGuard and @ClientCertificate(): run on every guarded Nest request",
  },
  {
    pkg: "nest",
    subpath: "i18n",
    file: "lib/i18n/index.ts",
    why: "I18nModule's middleware and @Locale()/@Text() on every Nest request",
  },
  {
    pkg: "nest",
    subpath: "security",
    file: "lib/security/index.ts",
    why: "SecurityGuard: decides every Nest request",
  },
];

/** The files `file`'s relative imports reach, `file` included (absolute paths). */
export function localGraph(file: string): Set<string> {
  const ts = new Bun.Transpiler({ loader: "ts" });
  const tsx = new Bun.Transpiler({ loader: "tsx" });
  const seen = new Set<string>();
  const stack = [file];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    if (!/\.[cm]?[jt]sx?$/.test(next) || !existsSync(next)) continue;
    const transpiler = next.endsWith(".tsx") ? tsx : ts;
    for (const { path } of transpiler.scanImports(readFileSync(next, "utf8"))) {
      if (!path.startsWith(".")) continue;
      try {
        stack.push(Bun.resolveSync(path, dirname(next)));
      } catch {
        // An unresolvable import is the type checker's to report.
      }
    }
  }
  return seen;
}

/**
 * What is wrong with `entries` in the packages under `root`: one line per
 * entry that is not its package's `exports` key for its file, or that the
 * package's `lib/index.ts` reaches (its root check already covers it).
 */
export function checkRequestEntries(
  entries: readonly RequestEntry[] = REQUEST_ENTRIES,
  root = ROOT,
): string[] {
  const problems: string[] = [];
  const roots = new Map<string, Set<string>>();
  for (const entry of entries) {
    const dir = join(root, "packages", entry.pkg);
    const label = `@bunnery/${entry.pkg}/${entry.subpath}`;
    const manifest = JSON.parse(
      readFileSync(join(dir, "package.json"), "utf8"),
    ) as { exports?: Record<string, unknown> };
    const target = manifest.exports?.[`./${entry.subpath}`];
    const source =
      typeof target === "object" && target !== null && "default" in target
        ? target.default
        : target;
    if (
      typeof source !== "string" ||
      normalize(join(dir, source)) !== normalize(join(dir, entry.file))
    ) {
      problems.push(
        `${label}: ./${entry.subpath} is not an exports entry for ${entry.file}`,
      );
      continue;
    }
    let reached = roots.get(entry.pkg);
    if (reached === undefined) {
      reached = localGraph(join(dir, "lib/index.ts"));
      roots.set(entry.pkg, reached);
    }
    if (reached.has(join(dir, entry.file))) {
      problems.push(
        `${label}: lib/index.ts reaches ${entry.file}, so its root check covers it`,
      );
    }
  }
  return problems;
}

/** Every entry checked, in the order they run. */
export function defaultEntries(root = ROOT): ExplainEntry[] {
  const pkgs = [
    "common",
    "contract",
    "encryption",
    "i18n",
    "signatures",
    "client",
    "nest",
    "jobs",
    "cache",
    "sql",
    "security",
    "auth",
    "ui",
  ].filter((pkg) => existsSync(join(root, "packages", pkg, "lib/index.ts")));
  const entries: ExplainEntry[] = pkgs.map((pkg) => ({
    label: `@bunnery/${pkg}`,
    pkg,
    file: "lib/index.ts",
  }));
  for (const ui of ["jobs", "security", "docs"]) {
    entries.push({
      label: `@bunnery/ui/${ui}`,
      pkg: "ui",
      file: `lib/${ui}/index.ts`,
    });
  }
  for (const entry of REQUEST_ENTRIES) {
    entries.push({
      label: `@bunnery/${entry.pkg}/${entry.subpath}`,
      pkg: entry.pkg,
      file: entry.file,
    });
  }
  return entries;
}

/**
 * The entries `selectors` name: a package (`ui`, every one of its entries),
 * an entry (`ui/jobs`) or a label (`@bunnery/ui/jobs`). None means all.
 * Throws on a selector that names nothing.
 */
export function selectEntries(
  all: ExplainEntry[],
  selectors: string[],
): ExplainEntry[] {
  if (selectors.length === 0) return all;
  const picked = new Set<ExplainEntry>();
  for (const selector of selectors) {
    const name = selector.replace(/^@bunnery\//, "");
    const hits = all.filter(
      (entry) =>
        entry.pkg === name || entry.label.slice("@bunnery/".length) === name,
    );
    if (hits.length === 0) {
      throw new Error(
        `no entry named ${selector}; the entries are ${all.map((e) => e.label.slice("@bunnery/".length)).join(", ")}`,
      );
    }
    for (const hit of hits) picked.add(hit);
  }
  return all.filter((entry) => picked.has(entry));
}

/** A number Bun printed with thousands separators. */
function count(text: string): number {
  return Number(text.replaceAll(",", ""));
}

/** The lines Bun prints for each share. */
const SHARES = {
  "your code":
    /([\d.]+)% of property accesses in your code run at full speed \(([\d,]+) of ([\d,]+)\)/,
  packages:
    /([\d.]+)% of property accesses in packages run at full speed \(([\d,]+) of ([\d,]+)\)/,
} as const;

/** The share Bun prints for `where` (`your code` or `packages`). */
export function parseShare(
  text: string,
  where: keyof typeof SHARES,
): Share | null {
  const match = SHARES[where].exec(text);
  if (!match) return null;
  return {
    percent: Number(match[1]),
    fullSpeed: count(match[2]),
    total: count(match[3]),
  };
}

/** A path Bun printed, relative to `packages/<pkg>`, as a repo path. */
export function repoPath(pkg: string, file: string): string {
  return normalize(join("packages", pkg, file)).replaceAll("\\", "/");
}

/** Whether a repo path is third-party code. */
function isPackageCode(path: string): boolean {
  return path.includes("node_modules/");
}

/** A `file(line,col): warning TS1000xx` line Bun prints. */
const DIAGNOSTIC = /^(.+?)\((\d+),\d+\): (?:warning|error) (TS100\d+):/;

/** Our code's `TS1000xx` diagnostics in `text`: code → sorted places. */
export function parseDiagnostics(
  pkg: string,
  text: string,
): Record<string, string[]> {
  const byCode = new Map<string, Set<string>>();
  for (const line of text.split("\n")) {
    const match = DIAGNOSTIC.exec(line.trim());
    if (!match) continue;
    const path = repoPath(pkg, match[1]);
    if (isPackageCode(path)) continue;
    const places = byCode.get(match[3]) ?? new Set<string>();
    places.add(`${path}:${match[2]}`);
    byCode.set(match[3], places);
  }
  return Object.fromEntries(
    [...byCode.keys()]
      .sort()
      .map((code) => [
        code,
        [...byCode.get(code)!].sort((a, b) =>
          a.localeCompare(b, "en", { numeric: true }),
        ),
      ]),
  );
}

/** One ranked place in `--explain=json`'s output: the fields read here. */
interface ExplainRow {
  level: string;
  runs: string;
  why?: string;
  file: string;
  line: number;
  inDependency: boolean;
  accesses?: number;
}

/** Whether a parsed JSON line is a ranked place. */
function isRow(value: unknown): value is ExplainRow {
  return (
    typeof value === "object" &&
    value !== null &&
    "rank" in value &&
    "level" in value &&
    "file" in value
  );
}

/** Our code's warnings, notes and causes from `--explain=json`'s output. */
export function parseRows(
  pkg: string,
  json: string,
): Pick<EntryRecord, "warnings" | "notes" | "causes"> {
  const warnings: ExplainWarning[] = [];
  let notes = 0;
  const causes = new Map<string, CauseCount>();
  for (const line of json.split("\n")) {
    if (!line.startsWith('{"rank"')) continue;
    const row: unknown = JSON.parse(line);
    if (!isRow(row) || row.inDependency) continue;
    const cause = row.why || "(unranked)";
    const accesses = row.accesses ?? 0;
    const tally = causes.get(cause) ?? { places: 0, accesses: 0 };
    tally.places++;
    tally.accesses += accesses;
    causes.set(cause, tally);
    if (row.level === "warn") {
      warnings.push({
        where: `${repoPath(pkg, row.file)}:${row.line}`,
        cause,
        runs: row.runs,
        accesses,
      });
    } else {
      notes++;
    }
  }
  return {
    warnings,
    notes,
    causes: Object.fromEntries(
      [...causes.keys()].sort().map((cause) => [cause, causes.get(cause)!]),
    ),
  };
}

/** The two outputs of one entry's runs. */
export interface RawRun {
  /** `--explain`'s output, then `exit <status>` and `bun <revision>` lines. */
  text: string;
  /** `--explain=json`'s output. */
  json: string;
}

/**
 * An entry's record from its two outputs; `revision` stands in when the text
 * names no `bun <revision>`, and `recordedAt` is when it is recorded.
 */
export function recordOf(
  entry: ExplainEntry,
  raw: RawRun,
  revision: string,
  recordedAt = new Date().toISOString(),
): EntryRecord {
  const exit = /^exit (\d+)$/m.exec(raw.text);
  return {
    pkg: entry.pkg,
    file: entry.file,
    recordedAt,
    bunRevision: /^bun (\S+)$/m.exec(raw.text)?.[1] ?? revision,
    exit: exit ? Number(exit[1]) : -1,
    ownCode: parseShare(raw.text, "your code"),
    packages: parseShare(raw.text, "packages"),
    ...parseRows(entry.pkg, raw.json),
    diagnostics: parseDiagnostics(entry.pkg, raw.text),
  };
}

/** The environment a check runs in: without the variables that switch Bun's output to a format for agents. */
function checkerEnv(): Record<string, string | undefined> {
  const env = { ...process.env };
  delete env.AGENT;
  delete env.CLAUDECODE;
  delete env.REPL_ID;
  return env;
}

/** Runs `bun check --aot <flag> <entry>` in the entry's package; its output. */
async function explain(
  root: string,
  entry: ExplainEntry,
  flag: string,
): Promise<{ out: string; exit: number }> {
  const child = Bun.spawn(
    [process.execPath, "check", "--aot", flag, entry.file],
    {
      cwd: join(root, "packages", entry.pkg),
      env: checkerEnv(),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 900_000,
    },
  );
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out: `${stdout}${stderr}`, exit };
}

/** Runs both explains for `entry` with the Bun of `revision`. */
export async function runEntry(
  root: string,
  entry: ExplainEntry,
  revision: string,
): Promise<RawRun> {
  const text = await explain(root, entry, "--explain");
  const json = await explain(root, entry, "--explain=json");
  return {
    text: `${text.out}\nexit ${text.exit}\nbun ${revision}\n`,
    json: json.out,
  };
}

/** Whether `raw` is a complete run: a clean exit and `--explain=json`'s totals. */
export function isComplete(raw: RawRun, record: EntryRecord): boolean {
  return (
    record.exit === 0 &&
    raw.json.split("\n").some((line) => line.startsWith('{"accesses"'))
  );
}

/** The file names an entry's raw outputs are kept under in `--raw`/`--from`. */
export function rawNames(entry: ExplainEntry): { text: string; json: string } {
  const base = entry.label.slice("@bunnery/".length).replaceAll("/", "_");
  return { text: `${base}.txt`, json: `${base}.json.txt` };
}

/** `bun --revision`. */
export function bunRevision(): string {
  const result = Bun.spawnSync([process.execPath, "--revision"], {
    stdout: "pipe",
  });
  return result.stdout.toString().trim();
}

/** A share as `59% (6,178 of 10,464)`. */
function showShare(share: Share | null): string {
  return share === null
    ? "n/a"
    : `${share.percent}% (${share.fullSpeed.toLocaleString("en-US")} of ${share.total.toLocaleString("en-US")})`;
}

/** `before → after (±n)` for two counts. */
function moved(before: number, after: number): string {
  const delta = after - before;
  return `${before} → ${after} (${delta > 0 ? "+" : ""}${delta})`;
}

/**
 * What moved between `before` and `after`, one line per figure, indented
 * under the entry's label; `nothing moved` when nothing did. Entries in one
 * and not the other are named as such.
 */
export function compareBaselines(
  before: Record<string, EntryRecord>,
  after: Record<string, EntryRecord>,
): string[] {
  const lines: string[] = [];
  for (const [label, now] of Object.entries(after)) {
    const was = before[label];
    if (was === undefined) {
      lines.push(`${label}: not in the baseline`);
      continue;
    }
    const changes: string[] = [];
    if (was.bunRevision !== now.bunRevision) {
      changes.push(`bun: ${was.bunRevision} → ${now.bunRevision}`);
    }
    if (was.exit !== now.exit) changes.push(`exit: ${was.exit} → ${now.exit}`);
    for (const [name, key] of [
      ["your code at full speed", "ownCode"],
      ["packages at full speed", "packages"],
    ] as const) {
      if (showShare(was[key]) !== showShare(now[key])) {
        changes.push(
          `${name}: ${showShare(was[key])} → ${showShare(now[key])}`,
        );
      }
    }
    if (was.warnings.length !== now.warnings.length) {
      changes.push(
        `warnings: ${moved(was.warnings.length, now.warnings.length)}`,
      );
    }
    const wasWhere = new Set(was.warnings.map((w) => w.where));
    const nowWhere = new Set(now.warnings.map((w) => w.where));
    for (const w of now.warnings) {
      if (!wasWhere.has(w.where)) {
        changes.push(
          `  new warning: ${w.where} ${w.cause} ${w.runs} (${w.accesses})`,
        );
      }
    }
    for (const w of was.warnings) {
      if (!nowWhere.has(w.where)) {
        changes.push(`  warning gone: ${w.where} ${w.cause} (${w.accesses})`);
      }
    }
    if (was.notes !== now.notes)
      changes.push(`notes: ${moved(was.notes, now.notes)}`);
    const causes = [
      ...new Set([...Object.keys(was.causes), ...Object.keys(now.causes)]),
    ].sort();
    for (const cause of causes) {
      const a = was.causes[cause] ?? { places: 0, accesses: 0 };
      const b = now.causes[cause] ?? { places: 0, accesses: 0 };
      if (a.places !== b.places || a.accesses !== b.accesses) {
        changes.push(
          `${cause}: places ${moved(a.places, b.places)}, accesses ${moved(a.accesses, b.accesses)}`,
        );
      }
    }
    const codes = [
      ...new Set([
        ...Object.keys(was.diagnostics),
        ...Object.keys(now.diagnostics),
      ]),
    ].sort();
    for (const code of codes) {
      const a = new Set(was.diagnostics[code] ?? []);
      const b = new Set(now.diagnostics[code] ?? []);
      for (const place of b) {
        if (!a.has(place)) changes.push(`${code} new: ${place}`);
      }
      for (const place of a) {
        if (!b.has(place)) changes.push(`${code} gone: ${place}`);
      }
    }
    lines.push(
      `${label}: ${changes.length === 0 ? "nothing moved" : ""}`.trimEnd(),
    );
    for (const change of changes) lines.push(`  ${change}`);
  }
  for (const label of Object.keys(before)) {
    if (!(label in after)) lines.push(`${label}: not run`);
  }
  return lines;
}

/** One summary line for an entry's record. */
export function summarise(label: string, record: EntryRecord): string {
  return `${label.padEnd(22)} your code ${showShare(record.ownCode)}, packages ${showShare(record.packages)}, ${record.warnings.length} warnings, ${record.notes} notes, exit ${record.exit}`;
}

/** The command line, parsed. */
export interface Options {
  /** The entries named, none for all. */
  selectors: string[];
  /** Report what moved against the baseline; write nothing. */
  compare: boolean;
  /** Keep each run's output in this directory. */
  raw?: string;
  /** Read each run's output from this directory instead of running. */
  from?: string;
  /** The baseline file (default {@link BASELINE} under the root). */
  baseline: string;
}

/** Parses the arguments; throws on a bad one. */
export function parseArgs(args: string[], root = ROOT): Options {
  const options: Options = {
    selectors: [],
    compare: false,
    baseline: join(root, BASELINE),
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = () => {
      const next = args[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    if (arg === "--compare") options.compare = true;
    else if (arg === "--raw") options.raw = value();
    else if (arg === "--from") options.from = value();
    else if (arg === "--baseline") options.baseline = value();
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else options.selectors.push(arg);
  }
  return options;
}

/** `file` relative to `root` when it is inside it, else as given. */
function shown(root: string, file: string): string {
  const rel = relative(root, file);
  return rel === "" || rel.startsWith("..") ? file : rel;
}

/**
 * Reads the baseline, or an empty one when there is none. An entry written
 * before entries carried their own `recordedAt` takes the file's, which was
 * when the whole file was recorded.
 */
export function readBaseline(file: string): ExplainBaseline {
  if (!existsSync(file))
    return { recordedAt: "", bunRevision: "", entries: {} };
  const read = JSON.parse(readFileSync(file, "utf8")) as Omit<
    ExplainBaseline,
    "entries"
  > & {
    entries: Record<
      string,
      Omit<EntryRecord, "recordedAt"> & { recordedAt?: string }
    >;
  };
  const entries: Record<string, EntryRecord> = {};
  for (const [
    label,
    { pkg, file: entryFile, recordedAt, ...rest },
  ] of Object.entries(read.entries)) {
    entries[label] = {
      pkg,
      file: entryFile,
      recordedAt: recordedAt ?? read.recordedAt,
      ...rest,
    };
  }
  return { ...read, entries };
}

/** Runs the command line; the exit status. */
export async function main(
  args: string[],
  root = ROOT,
  log: (line: string) => void = console.log,
): Promise<number> {
  let options: Options;
  let entries: ExplainEntry[];
  try {
    options = parseArgs(args, root);
    entries = selectEntries(defaultEntries(root), options.selectors);
  } catch (error) {
    log(`aot-explain: ${(error as Error).message}`);
    log(
      "usage: bun scripts/aot-explain.ts [<package>|<package>/<entry>…] [--compare] [--raw <dir>] [--from <dir>] [--baseline <file>]",
    );
    return 2;
  }
  const revision = bunRevision();
  const recordedAt = new Date().toISOString();
  const records: Record<string, EntryRecord> = {};
  let incomplete = 0;
  for (const entry of entries) {
    const names = rawNames(entry);
    let raw: RawRun;
    if (options.from !== undefined) {
      raw = {
        text: readFileSync(join(options.from, names.text), "utf8"),
        json: readFileSync(join(options.from, names.json), "utf8"),
      };
    } else {
      raw = await runEntry(root, entry, revision);
      if (options.raw !== undefined) {
        mkdirSync(options.raw, { recursive: true });
        writeFileSync(join(options.raw, names.text), raw.text);
        writeFileSync(join(options.raw, names.json), raw.json);
      }
    }
    const record = recordOf(entry, raw, revision, recordedAt);
    if (!isComplete(raw, record)) {
      incomplete++;
      log(`${entry.label}: the run did not complete (exit ${record.exit})`);
    }
    records[entry.label] = record;
    log(summarise(entry.label, record));
  }
  const baseline = readBaseline(options.baseline);
  if (options.compare) {
    log("");
    log(`against ${shown(root, options.baseline)}:`);
    for (const line of compareBaselines(
      Object.fromEntries(
        Object.entries(baseline.entries).filter(([label]) => label in records),
      ),
      records,
    )) {
      log(line);
    }
  } else {
    const merged: ExplainBaseline = {
      recordedAt,
      bunRevision: revision,
      entries: { ...baseline.entries, ...records },
    };
    mkdirSync(join(options.baseline, ".."), { recursive: true });
    writeFileSync(options.baseline, `${JSON.stringify(merged, null, 2)}\n`);
    log(`wrote ${shown(root, options.baseline)}`);
  }
  return incomplete === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
