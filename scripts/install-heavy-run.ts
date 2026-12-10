// Installs the machine's shared heavy-run tools from this repository:
// `scripts/heavy-run.sh` and `scripts/heavy-queue.sh` become
// `/tmp/claude-1000/bunnery-heavy-run.sh` and `bunnery-heavy-queue.sh`.
//
//   bun scripts/install-heavy-run.ts              # install or refresh
//   bun scripts/install-heavy-run.ts --dry-run    # print the plan, write nothing
//   bun scripts/install-heavy-run.ts --dir <path> # somewhere else
//
// Run it after any change to those scripts, and again after a reboot clears
// /tmp. Each file is written to a temporary name beside its target, made
// executable and renamed over it, so a reader never sees half a file and a job
// already running keeps the file it opened: bash reads its script as it goes,
// and a rename leaves the old inode alone where writing in place would change
// the script under it. The wrapper it replaces is kept as
// `bunnery-heavy-run.prev.sh`.
//
// The old names. Until the checkout was renamed from bun-node to bunnery, the
// wrapper was `bun-node-heavy-run.sh` and its state `bun-node-heavy*` (the
// slot locks, the reserve, waiting, turnstile and exclusive locks, the streak,
// the history, the jobs directory) and `bun-node-sessions`. Wrappers started
// under the old name may still be running or queued when this installs, and
// they keep using the old names to the end. So the install goes in four steps,
// in this order:
//
//   1. Link. While an old wrapper may still run (its file is a real wrapper,
//      not the shim below, or a process is running it), each new state name
//      becomes a symlink to the old one, so both wrappers open the same inode
//      for every lock: slot 1 stays one lock file whichever wrapper, or plain
//      `flock`, takes it. A dangling link is fine: whichever wrapper creates
//      the file first creates it under the old name.
//   2. Install the new scripts, which find the state linked.
//   3. Shim. The old wrapper and queue paths become short scripts that `exec`
//      the new ones, so a command written the old way still works, and from
//      here on no new wrapper starts under the old name.
//   4. Move. Once no process runs an old wrapper, each old state file is
//      renamed over its new name's symlink: the inode is kept, so a lock held
//      through the link stays held, and the history and tickets carry over.
//      While one still runs, this step waits for the next install.
//
// After a reboot nothing old is left, and only the shims are made.
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/** Where the installed copies live unless `--dir` says otherwise. */
export const DEFAULT_DIR = "/tmp/claude-1000";

/** Each source file in `scripts/`, and the name it is installed under. */
export const INSTALLED = [
  { source: "heavy-run.sh", target: "bunnery-heavy-run.sh" },
  { source: "heavy-queue.sh", target: "bunnery-heavy-queue.sh" },
] as const;

/** The name the replaced wrapper is kept under. */
export const PREVIOUS_WRAPPER = "bunnery-heavy-run.prev.sh";

/**
 * The installed names from before the rename, each made a shim that runs the
 * new script of the same role.
 */
export const LEGACY_SHIMS = [
  { legacy: "bun-node-heavy-run.sh", target: "bunnery-heavy-run.sh" },
  { legacy: "bun-node-heavy-queue.sh", target: "bunnery-heavy-queue.sh" },
] as const;

/**
 * The files an old wrapper may be running from: its installed name and the
 * `.prev` copy the old installer kept.
 */
export const LEGACY_WRAPPERS = [
  "bun-node-heavy-run.sh",
  "bun-node-heavy-run.prev.sh",
] as const;

const LEGACY_PREFIX = "bun-node-heavy";
const PREFIX = "bunnery-heavy";

/**
 * Slot locks linked even when no old one exists yet, since a wrapper creates
 * slot N's lock only when it first tries slot N: 1 to this, beyond the
 * default two slots, for a caller that sets `HEAVY_SLOTS`.
 */
export const LINKED_SLOTS = 8;

/** One piece of the wrapper's state, under its old name and its new one. */
export interface StateName {
  /** The name before the rename, in the install directory. */
  legacy: string;
  /** The name the wrapper uses now. */
  current: string;
  /** The jobs directory is a directory; everything else is a file. */
  kind: "file" | "dir";
  /** How two copies of the file are combined (see `mergeLines`), if they can be. */
  merge?: "history" | "lines";
}

/**
 * Every state name to link or move in `dir`: the fixed ones, slot locks 1 to
 * `LINKED_SLOTS`, and any other `bun-node-heavy*` entry already there (a slot
 * beyond those), the scripts and temporary files aside.
 */
export function stateNames(dir: string): StateName[] {
  const names = new Map<string, StateName>();
  const add = (legacy: string, current: string, extra: Partial<StateName>) =>
    names.set(legacy, { legacy, current, kind: "file", ...extra });
  const suffixes = [
    ".lock",
    ".reserve.lock",
    ".waiting.lock",
    ".turnstile.lock",
    ".exclusive.lock",
    ".streak",
    ".streak.lock",
  ];
  for (let slot = 2; slot <= LINKED_SLOTS; slot++)
    suffixes.push(`.${slot}.lock`);
  for (const suffix of suffixes)
    add(`${LEGACY_PREFIX}${suffix}`, `${PREFIX}${suffix}`, {});
  add(`${LEGACY_PREFIX}-history.tsv`, `${PREFIX}-history.tsv`, {
    merge: "history",
  });
  add(`${LEGACY_PREFIX}-jobs`, `${PREFIX}-jobs`, { kind: "dir" });
  add("bun-node-sessions", "bunnery-sessions", { merge: "lines" });
  const scripts = new Set<string>(LEGACY_WRAPPERS);
  for (const { legacy } of LEGACY_SHIMS) scripts.add(legacy);
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {}
  for (const entry of entries) {
    if (!entry.startsWith(LEGACY_PREFIX) || names.has(entry)) continue;
    if (scripts.has(entry) || entry.includes(".tmp-")) continue;
    add(entry, PREFIX + entry.slice(LEGACY_PREFIX.length), {});
  }
  return [...names.values()];
}

/** The text of the shim installed at an old name: it runs `target`. */
export function shimText(target: string): string {
  const quoted = `'${target.replaceAll("'", `'\\''`)}'`;
  return [
    "#!/bin/bash",
    "# The heavy-run tools' name from before the checkout was renamed to",
    "# bunnery. Installed by `bun scripts/install-heavy-run.ts`; it runs the",
    "# script under its new name.",
    `exec ${quoted} "$@"`,
    "",
  ].join("\n");
}

/**
 * The processes running an old wrapper from `dir`: an argument of their
 * command line is one of `LEGACY_WRAPPERS` there. Read from /proc.
 */
export function legacyWrappersRunning(dir: string): number[] {
  const paths = new Set(LEGACY_WRAPPERS.map((name) => join(dir, name)));
  const found: number[] = [];
  let pids: string[] = [];
  try {
    pids = readdirSync("/proc").filter((entry) => /^\d+$/.test(entry));
  } catch {
    return found;
  }
  for (const pid of pids) {
    if (Number(pid) === process.pid) continue;
    let argv: string[];
    try {
      argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    } catch {
      continue;
    }
    if (argv.some((arg) => paths.has(arg))) found.push(Number(pid));
  }
  return found;
}

export interface InstallOptions {
  /** The directory to install into. Default `/tmp/claude-1000`. */
  dir?: string;
  /** Plan only: report each step, write nothing. Default `false`. */
  dryRun?: boolean;
  /** Where the source scripts are. Default this file's directory. */
  sourceDir?: string;
  /**
   * The processes running an old wrapper from `dir`. Default
   * `legacyWrappersRunning`; tests pass their own.
   */
  legacyRunning?: (dir: string) => number[];
}

export interface InstallStep {
  /**
   * `create-dir`: the directory was missing. `keep-previous`: the installed
   * wrapper is saved as `.prev`. `install`: the file is new or changed.
   * `unchanged`: the installed copy is already identical, so nothing is
   * written. `link`: a new state name is made a symlink to its old name.
   * `relink`: a new state name that held a copy of its own is made that
   * symlink. `move`: an old state file is renamed to its new name. `merge`:
   * two copies are combined into one. `shim`: an old script name is made a
   * shim. `legacy-running`: old wrappers still run (`pids`), so the state
   * stays linked rather than moved until the next install.
   */
  action:
    | "create-dir"
    | "keep-previous"
    | "install"
    | "unchanged"
    | "link"
    | "relink"
    | "move"
    | "merge"
    | "shim"
    | "legacy-running";
  /** The file or directory the step writes, or would write. */
  path: string;
  /** For `legacy-running`: the processes still running an old wrapper. */
  pids?: number[];
}

/**
 * Writes `content` to `target` atomically: a temporary file in the same
 * directory, made executable, then renamed over the target.
 */
function writeAtomically(target: string, content: Uint8Array | string) {
  const temp = `${target}.tmp-${process.pid}`;
  try {
    // Exclusive: a leftover temporary file of this pid is a bug worth failing
    // on, not one to write through.
    writeFileSync(temp, content, { flag: "wx" });
    chmodSync(temp, 0o755);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Makes `path` a symlink to `target`, replacing what is there in one rename. */
function symlinkAtomically(target: string, path: string) {
  const temp = `${path}.tmp-${process.pid}`;
  try {
    symlinkSync(target, temp);
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function lstat(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

/** Whether `path` is a symlink to `target` exactly. */
function linksTo(path: string, target: string): boolean {
  return (
    lstat(path)?.isSymbolicLink() === true && readlinkSync(path) === target
  );
}

/**
 * Combines two copies of a state file: the history sorted by its first field
 * (the epoch, so the last ten runs stay the last ten), stable; other files
 * keep `first`'s lines and add those of `second` it lacks.
 */
export function mergeLines(
  first: string,
  second: string,
  how: "history" | "lines",
): string {
  const lines = (text: string) => text.split("\n").filter(Boolean);
  let out: string[];
  if (how === "history") {
    const epoch = (line: string) => Number(line.split("\t")[0]) || 0;
    out = [...lines(first), ...lines(second)]
      .map((line, index) => ({ line, index }))
      .sort((a, b) => epoch(a.line) - epoch(b.line) || a.index - b.index)
      .map(({ line }) => line);
  } else {
    out = [...new Set([...lines(first), ...lines(second)])];
  }
  return out.length ? `${out.join("\n")}\n` : "";
}

/** Moves each entry of directory `from` that `to` lacks into `to`, then removes `from` if empty. */
function moveEntries(from: string, to: string) {
  for (const entry of readdirSync(from)) {
    if (lstat(join(to, entry))) continue;
    try {
      renameSync(join(from, entry), join(to, entry));
    } catch {}
  }
  try {
    rmdirSync(from);
  } catch {}
}

/** Step 1: points each new state name at its old one. */
function linkState(dir: string, dryRun: boolean, steps: InstallStep[]) {
  for (const name of stateNames(dir)) {
    const legacy = join(dir, name.legacy);
    const current = join(dir, name.current);
    if (linksTo(current, name.legacy)) continue;
    const now = lstat(current);
    const old = lstat(legacy);
    if (!now) {
      steps.push({ action: "link", path: current });
      if (dryRun) continue;
      if (name.kind === "dir" && !old) mkdirSync(legacy);
      symlinkSync(name.legacy, current);
      continue;
    }
    // A copy of its own under the new name: only the wrapper run from the
    // repository before an install makes one. Its content joins the old
    // name's, and the name becomes the link.
    steps.push({ action: "relink", path: current });
    if (dryRun) continue;
    if (name.kind === "dir") {
      if (!now.isDirectory()) continue;
      if (!old) mkdirSync(legacy);
      moveEntries(current, legacy);
      if (!lstat(current)) symlinkSync(name.legacy, current);
      continue;
    }
    if (name.merge && now.isFile()) {
      const theirs = old ? readFileSync(legacy, "utf8") : "";
      const mine = readFileSync(current, "utf8");
      writeFileSync(legacy, mergeLines(theirs, mine, name.merge));
    }
    symlinkAtomically(name.legacy, current);
  }
}

/** Step 4: renames each old state file over its new name. */
function moveState(dir: string, dryRun: boolean, steps: InstallStep[]) {
  for (const name of stateNames(dir)) {
    const legacy = join(dir, name.legacy);
    const current = join(dir, name.current);
    const linked = linksTo(current, name.legacy);
    const now = lstat(current);
    const old = lstat(legacy);
    if (linked && !old && name.kind === "file") {
      // A dangling link: create the file through it first, so a wrapper
      // opening the new name meanwhile gets the inode moved below.
      steps.push({ action: "move", path: current });
      if (dryRun) continue;
      closeSync(openSync(current, "a"));
      renameSync(legacy, current);
      continue;
    }
    if (!old) {
      // A link with nothing behind it (a directory removed by hand).
      if (linked) {
        steps.push({ action: "move", path: current });
        if (!dryRun) unlinkSync(current);
      }
      continue;
    }
    if (!now || linked) {
      steps.push({ action: "move", path: current });
      if (dryRun) continue;
      if (name.kind === "file") {
        // Replaces the symlink itself, in one step: the inode is kept.
        renameSync(legacy, current);
        continue;
      }
      // A directory cannot be renamed over a symlink, so the link goes first.
      // A wrapper that makes the directory in between makes an empty one,
      // which the rename replaces; if it already wrote into it, the entries
      // are moved one by one instead.
      if (linked) unlinkSync(current);
      try {
        renameSync(legacy, current);
      } catch {
        moveEntries(legacy, current);
      }
      continue;
    }
    // Both names hold copies of their own.
    if (name.kind === "dir") {
      if (!now.isDirectory() || !old.isDirectory()) continue;
      steps.push({ action: "merge", path: current });
      if (!dryRun) moveEntries(legacy, current);
      continue;
    }
    if (name.merge && now.isFile() && old.isFile()) {
      steps.push({ action: "merge", path: current });
      if (dryRun) continue;
      const merged = mergeLines(
        readFileSync(legacy, "utf8"),
        readFileSync(current, "utf8"),
        name.merge,
      );
      const temp = `${current}.tmp-${process.pid}`;
      writeFileSync(temp, merged, { flag: "wx" });
      renameSync(temp, current);
      unlinkSync(legacy);
    }
    // An old lock beside a new one of its own: no old wrapper is left to take
    // it, so it is left alone rather than guessed at.
  }
}

/** Installs (or with `dryRun`, plans) the heavy-run scripts; returns the steps. */
export function installHeavyRun(options: InstallOptions = {}): InstallStep[] {
  const dir = options.dir ?? DEFAULT_DIR;
  const sourceDir = options.sourceDir ?? import.meta.dir;
  const dryRun = options.dryRun ?? false;
  const legacyRunning = options.legacyRunning ?? legacyWrappersRunning;
  const steps: InstallStep[] = [];

  // Read every source first, so a missing one fails before anything changes.
  const files = INSTALLED.map(({ source, target }) => ({
    content: readFileSync(join(sourceDir, source)),
    target: join(dir, target),
  }));
  const shims = LEGACY_SHIMS.map(({ legacy, target }) => ({
    content: shimText(join(dir, target)),
    target: join(dir, legacy),
  }));

  if (!existsSync(dir)) {
    steps.push({ action: "create-dir", path: dir });
    if (!dryRun) mkdirSync(dir, { recursive: true });
  }

  // 1. While an old wrapper may run, the new names point at the old state.
  const oldWrapper = shims[0].target;
  const oldIsReal =
    existsSync(oldWrapper) &&
    readFileSync(oldWrapper, "utf8") !== shims[0].content;
  if (oldIsReal || legacyRunning(dir).length > 0) linkState(dir, dryRun, steps);

  // 2. The scripts.
  for (const { content, target } of files) {
    const current = existsSync(target) ? readFileSync(target) : undefined;
    if (current?.equals(content)) {
      steps.push({ action: "unchanged", path: target });
      continue;
    }
    if (current && target.endsWith(INSTALLED[0].target)) {
      const previous = join(dir, PREVIOUS_WRAPPER);
      steps.push({ action: "keep-previous", path: previous });
      if (!dryRun) {
        const temp = `${previous}.tmp-${process.pid}`;
        try {
          copyFileSync(target, temp);
          chmodSync(temp, 0o755);
          renameSync(temp, previous);
        } catch (error) {
          rmSync(temp, { force: true });
          throw error;
        }
      }
    }
    steps.push({ action: "install", path: target });
    if (!dryRun) writeAtomically(target, content);
  }

  // 3. The old script names run the new scripts.
  for (const { content, target } of shims) {
    if (existsSync(target) && readFileSync(target, "utf8") === content)
      continue;
    steps.push({ action: "shim", path: target });
    if (!dryRun) writeAtomically(target, content);
  }

  // 4. Once no old wrapper runs, the old state moves to the new names.
  const running = legacyRunning(dir);
  if (running.length > 0)
    steps.push({ action: "legacy-running", path: oldWrapper, pids: running });
  else moveState(dir, dryRun, steps);
  return steps;
}

const USAGE = `usage: bun scripts/install-heavy-run.ts [--dir <path>] [--dry-run]

Installs scripts/heavy-run.sh and scripts/heavy-queue.sh as
<dir>/bunnery-heavy-run.sh and <dir>/bunnery-heavy-queue.sh
(default dir ${DEFAULT_DIR}), keeping the replaced wrapper as
${PREVIOUS_WRAPPER}. The old names, <dir>/bun-node-heavy-run.sh and
<dir>/bun-node-heavy-queue.sh, become shims that run the new ones. The old
bun-node-heavy* state is linked to the new names while a wrapper started
under the old name still runs, and moved to them once none does (run this
again to finish). --dry-run prints the plan and writes nothing.`;

/** Parses the command line; returns the options, or a usage error message. */
export function parseArgs(argv: string[]): InstallOptions | { error: string } {
  const options: InstallOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--dir") {
      const value = argv[++i];
      if (!value) return { error: "--dir needs a path" };
      options.dir = value;
    } else if (arg.startsWith("--dir="))
      options.dir = arg.slice("--dir=".length);
    else return { error: `unknown argument: ${arg}` };
  }
  return options;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const options = parseArgs(argv);
  if ("error" in options) {
    console.error(`${options.error}\n\n${USAGE}`);
    process.exit(2);
  }
  const steps = installHeavyRun(options);
  const verb = options.dryRun ? "would " : "";
  for (const { action, path, pids } of steps) {
    const text = {
      "create-dir": `${verb}create ${path}`,
      "keep-previous": `${verb}keep the installed wrapper as ${path}`,
      install: `${verb}install ${path}`,
      unchanged: `${path} is already current`,
      link: `${verb}link ${path} to its old name`,
      relink: `${verb}replace ${path} with a link to its old name`,
      move: `${verb}move the old state to ${path}`,
      merge: `${verb}merge both copies into ${path}`,
      shim: `${verb}make ${path} run the new script`,
      "legacy-running": `wrappers started as ${path} still run (pid ${pids?.join(", ")}): the state stays linked; run this again once they end to move it`,
    }[action];
    console.log(text);
  }
  if (!options.dryRun && steps.some((s) => s.action === "install")) {
    console.log("Jobs already running keep the copy they started with.");
  }
}

if (import.meta.main) main();
