#!/usr/bin/env bun
/**
 * The bunnery rename (`docs/plans/rename-bunnery/README.md` §3): the
 * `@kingsleyweb/bun-<x>` packages become `@bunnery/<x>`, in `packages/<x>`,
 * with their examples in `examples/<x>`. Every change is made by a pass of this
 * script, repeatable, and checked; the same passes settle a rebase over them.
 *
 * ```bash
 * bun scripts/rename.ts --folders    # git mv the package and example folders, nothing else
 * bun scripts/rename.ts --paths      # packages/bun-<x> → packages/<x>, examples/…, ../bun-<x>
 * bun scripts/rename.ts --names      # @kingsleyweb/bun-<x> → @bunnery/<x>, and its other spellings
 * bun scripts/rename.ts --prose      # a whole bun-<x> in prose → @bunnery/<x>
 * bun scripts/rename.ts --messages   # "bun-<x>: …" literals in lib/ → "@bunnery/<x>: …"
 * bun scripts/rename.ts              # the passes .git-blame-ignore-revs lists (a rebased branch's step 4)
 * bun scripts/rename.ts --check      # change nothing; exit 1 on anything a made pass would still change
 * bun scripts/rename.ts --resolve    # in a rebase over the rename: settle its conflicts
 * bun scripts/rename.ts --list-bare  # every quoted "bun-<x>" in code, for sorting into path or value
 * ```
 *
 * **What is never touched**, by any pass or by `--check`: `CHANGELOG.md`,
 * every `evidence/` folder, the rename plan itself, this script and its test,
 * the lockfiles (`bun install` regenerates them), binary files and symlinks,
 * and the lines between a `rename-map:begin` and a `rename-map:end` marker
 * (the map of old to new names, which must keep naming the old ones).
 * `--names` also leaves `docs/releasing.md`, which holds history and is edited
 * by hand.
 *
 * **A name is whole** when what follows it is not a letter, a digit or `-`, so
 * `bun-jobs-ui` and `bun-jobs-provider-<platform>` are never read as
 * `bun-jobs`. Retired and planned-only names (`@kingsleyweb/bun-jobs-ui`,
 * `@kingsleyweb/bun-api-docs-ui`, `@kingsleyweb/bun-security-ui`, …) stay as
 * records: see {@link KEPT_NAMES}.
 *
 * **After each pass** the changed files in `bun fmt`'s scope are formatted, and
 * the pass verifies, exiting 1 on any failure: a second run changes nothing,
 * `bun fmt --check` over the changed files is clean, each set of copied build
 * files is still identical, no Markdown `#anchor` link that resolved before
 * the pass is broken by it, and after `--prose` every code fence is unchanged.
 * `--folders` instead checks that the index holds exact renames only (`R100`).
 *
 * **`--resolve`** settles the conflicts of a rebase whose target already holds
 * the rename. A new file in a moved folder stops with `CONFLICT (file
 * location)`; git has already put it at the new path, and it is staged (with
 * the target's text passes applied). Any other conflict with all three sides
 * is merged again in the renamed space: the passes the target has had are
 * applied to the common ancestor and to the replayed commit's side, and
 * `git merge-file` merges those with the target's side, so the target's own
 * hand edits survive. What still conflicts is left, with markers, for a hand
 * resolution. It refuses unless the target contains a rename commit that
 * `.git-blame-ignore-revs` lists under a `# rename: --<pass>` label (read
 * from the working tree, the target and `--revs-from <ref>`, by default
 * `origin/develop`). The recipe is in the project guide, beside the
 * reformat's.
 */
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import process from "node:process";

/** The ten packages, by their name without the scope and the `bun-` prefix. */
export const PACKAGES = [
  "common",
  "contract",
  "nest",
  "jobs",
  "ui",
  "cache",
  "client",
  "security",
  "sql",
  "auth",
] as const;

/** The example folders that move with their package. */
export const EXAMPLES = [
  "auth",
  "cache",
  "common",
  "jobs",
  "nest",
  "security",
  "ui",
] as const;

/** Names in the map with no folder yet: the held bun-views plan's package. */
export const PLANNED = ["views"] as const;

/**
 * Names after `@kingsleyweb/bun-` that stay as written: packages retired
 * before the rename, and packages that plans considered and never shipped.
 */
export const KEPT_NAMES = [
  "jobs-ui",
  "api-docs-ui",
  "security-ui",
  "otel",
  "nest-jobs",
  "jobs-adapters",
] as const;

/** The passes, in the order they are made. */
export const PASSES = [
  "folders",
  "paths",
  "names",
  "prose",
  "messages",
] as const;

/** One pass of the rename. */
export type Pass = (typeof PASSES)[number];

/** The passes that edit text, in order. */
const TEXT_PASSES: readonly Pass[] = ["paths", "names", "prose", "messages"];

/** The rename plan's folder: a record of the old names, never rewritten. */
export const PLAN_DIR = "docs/plans/rename-bunnery/";

/**
 * Files that must name the old spellings: this script and its test, and the
 * agent skill's guard and its test, which refuse them.
 */
export const SELF = [
  "scripts/rename.ts",
  "scripts/__tests__/rename.test.ts",
  "scripts/skillCheck.ts",
  "scripts/__tests__/skill.test.ts",
];

/** The line that starts a region no pass touches. */
const FREEZE_BEGIN = "rename-map:begin";
/** The line that ends it. */
const FREEZE_END = "rename-map:end";

/** How many paths go to one `bun fmt` call. */
const CHUNK = 400;

const P = PACKAGES.join("|");
const PV = [...PACKAGES, ...PLANNED].join("|");
const E = EXAMPLES.join("|");
const KEPT = KEPT_NAMES.join("|");
/** What may not follow a whole name. */
const WHOLE = "(?![A-Za-z0-9-])";

// ---------------------------------------------------------------------------
// Running commands

/** The result of one command. */
interface Run {
  /** Its exit status. */
  code: number;
  /** Its standard output. */
  stdout: string;
  /** Its standard error. */
  stderr: string;
}

/**
 * The environment for child commands: without `AGENT`, `CLAUDECODE` and
 * `REPL_ID`, which switch Bun's output to the tagged format for AI agents.
 */
function childEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.AGENT;
  delete env.CLAUDECODE;
  delete env.REPL_ID;
  return env;
}

/** Runs a command in `cwd` and captures it. */
function run(cmd: string[], cwd: string, stdin?: string): Run {
  const p = Bun.spawnSync(cmd, {
    cwd,
    env: childEnv(),
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: p.exitCode,
    stdout: p.stdout.toString(),
    stderr: p.stderr.toString(),
  };
}

/** Runs `git` in `root`, failing loudly. */
function git(root: string, ...args: string[]): string {
  const r = run(["git", ...args], root);
  if (r.code !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Runs `bun fmt` with `args` in `root`. `--no-script`: never a package's `fmt` script. */
function bunFmt(root: string, args: string[]): Run {
  return run([process.execPath, "fmt", "--no-script", ...args], root);
}

/** The tracked files `bun fmt` formats from `root`. */
function fmtScope(root: string): Set<string> {
  const listed = bunFmt(root, ["--list-files"]);
  if (listed.code !== 0)
    throw new Error(`bun fmt --list-files failed: ${listed.stderr.trim()}`);
  return new Set(
    listed.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
  );
}

/** `bun fmt` over `files` in chunks (`--list-different` with `check`); the failed calls' output. */
function formatFiles(
  root: string,
  files: readonly string[],
  check = false,
): string[] {
  const failures: string[] = [];
  for (let i = 0; i < files.length; i += CHUNK) {
    const r = bunFmt(root, [
      ...(check ? ["--list-different"] : []),
      ...files.slice(i, i + CHUNK),
    ]);
    if (r.code !== 0) failures.push((r.stdout + r.stderr).trim());
  }
  return failures;
}

// ---------------------------------------------------------------------------
// Which files

/** Whether `file` is a record that stays as written: evidence or the changelog. */
export function isRecord(file: string): boolean {
  return (
    file === "CHANGELOG.md" ||
    file.endsWith("/CHANGELOG.md") ||
    /(?:^|\/)evidence\//.test(file)
  );
}

/** Whether no pass and no check ever reads `file`. */
export function isUntouchable(file: string): boolean {
  return (
    isRecord(file) ||
    file.startsWith(PLAN_DIR) ||
    SELF.includes(file) ||
    /(?:^|\/)bun\.lock$/.test(file)
  );
}

/** The site's reference pages: their text fields are public prose, their `from` the README sections they quote. */
const SITE_REFERENCE_RE = /^site\/content\/[^/]+\/reference\.json$/;

/** Whether `pass` may edit `file` at all (its own rules still choose the lines). */
export function inScope(pass: Pass, file: string): boolean {
  if (isUntouchable(file)) return false;
  switch (pass) {
    case "folders":
      return false;
    case "paths":
      return true;
    case "names":
      return file !== "docs/releasing.md";
    case "prose":
      if (
        file === "docs/releasing.md" ||
        file.startsWith("benchmarks/results/")
      )
        return false;
      return (
        (/\.mdx?$/.test(file) &&
          (!file.startsWith("docs/plans/") ||
            file === "docs/plans/README.md")) ||
        /\.(?:[cm]?[jt]sx?|sh)$/.test(file) ||
        /(?:^|\/)package\.json$/.test(file) ||
        SITE_REFERENCE_RE.test(file)
      );
    case "messages":
      return /^packages\/[^/]+\/lib\/.*\.tsx?$/.test(file);
  }
}

/** The tracked files of `root`. */
function trackedFiles(root: string): string[] {
  return git(root, "ls-files", "-z").split("\0").filter(Boolean);
}

/** A tracked file's text, or `undefined` for a binary file, a symlink or a missing file. */
export function readText(root: string, file: string): string | undefined {
  const p = join(root, file);
  if (!existsSync(p)) return undefined;
  const st = lstatSync(p);
  if (!st.isFile()) return undefined;
  const buf = readFileSync(p);
  if (buf.subarray(0, 8000).includes(0)) return undefined;
  return buf.toString("utf8");
}

/** A README's note of the package's former name, under its title: a record, kept whole. */
const FORMER_NAME_RE =
  /^(?:> )?Formerly `@kingsleyweb\/bun-[a-z]+` \(3\.x and earlier\)\.$/;

/** For each line of `text`, whether it sits in a `rename-map` region (the markers included) or is a former-name note. */
export function frozenLines(lines: readonly string[]): boolean[] {
  const out: boolean[] = [];
  let frozen = false;
  for (const line of lines) {
    if (line.includes(FREEZE_BEGIN)) frozen = true;
    out.push(frozen || FORMER_NAME_RE.test(line));
    if (line.includes(FREEZE_END)) frozen = false;
  }
  return out;
}

/** Applies `fn` to each line outside the frozen regions. */
function perLine(text: string, fn: (line: string) => string): string {
  const lines = text.split("\n");
  const frozen = frozenLines(lines);
  return lines.map((l, i) => (frozen[i] ? l : fn(l))).join("\n");
}

// ---------------------------------------------------------------------------
// The text passes

/** `packages/bun-<x>`, `examples/bun-<x>`, with `/` or `\/` (in a regex literal). */
const PATH_RE = new RegExp(
  `(?<![\\w-])(packages\\\\?/)bun-(${PV})${WHOLE}|(?<![\\w-])(examples\\\\?/)bun-(${E})${WHOLE}`,
  "g",
);

/** A run of `../` and a `bun-<x>` after it. */
const RELATIVE_RE = new RegExp(
  `(?<![./\\w-])((?:\\.\\./)+)bun-(${[...new Set([...PACKAGES, ...EXAMPLES])].join("|")})${WHOLE}`,
  "g",
);

/**
 * Whether `../`… `bun-<x>`, written in `file`, names a moved folder:
 * `packages/bun-<x>` or `examples/bun-<x>`. A folder only moves to a name of
 * the same depth, so resolving from the file's new place gives the same
 * answer as from its old one.
 */
function relativeIsMoved(file: string, dots: string, name: string): boolean {
  const target = posix.normalize(posix.join(posix.dirname(file), dots + name));
  const m = /^(packages|examples)\/bun-([a-z]+)$/.exec(target);
  if (!m) return false;
  return m[1] === "packages"
    ? (PACKAGES as readonly string[]).includes(m[2] ?? "")
    : (EXAMPLES as readonly string[]).includes(m[2] ?? "");
}

/** The `--paths` pass over one file's text. */
export function pathsText(text: string, file: string): string {
  return perLine(text, (line) =>
    line
      .replace(
        PATH_RE,
        (_m, pk?: string, px?: string, ek?: string, ex?: string) =>
          pk ? `${pk}${px}` : `${ek}${ex}`,
      )
      .replace(RELATIVE_RE, (m, dots: string, name: string) =>
        relativeIsMoved(file, dots, `bun-${name}`) ? `${dots}${name}` : m,
      ),
  );
}

/** The ordered replacements of `--names`: the condition, the names, the other spellings, the bare scope. */
const NAME_RULES: readonly [RegExp, string][] = [
  // 1. The custom condition.
  [/@kingsleyweb(\\?\/)source(?![A-Za-z0-9-])/g, "@bunnery$1source"],
  // 2. The eleven names, as specifiers (`/`) or escaped in a regex (`\/`).
  [new RegExp(`@kingsleyweb(\\\\?/)bun-(${PV})${WHOLE}`, "g"), "@bunnery$1$2"],
  // 3. URL-encoded, tarball, consumer-check folder and Markdown anchor forms.
  [
    new RegExp(`(%40|@)kingsleyweb(%2[fF])bun-(${PV})${WHOLE}`, "g"),
    "$1bunnery$2$3",
  ],
  [new RegExp(`kingsleyweb-bun-(${P})-(?![A-Za-z])`, "g"), "bunnery-$1-"],
  [new RegExp(`kingsleyweb_bun-(${P})${WHOLE}`, "g"), "bunnery_$1"],
  [
    new RegExp(
      `kingsleywebbun-(${PV})(?!-(?:ui|jobs|adapters)(?![a-z0-9]))`,
      "g",
    ),
    "bunnery$1",
  ],
  // 4. The bare scope, unless a kept or unknown `bun-…` name follows it, or it
  // is part of an e-mail address or a domain.
  [/%40kingsleyweb(?!%2[fF]bun-)/g, "%40bunnery"],
  [/(?<![\w.%+-])@kingsleyweb(?!(?:\\?\/|%2[fF])bun-|\.[A-Za-z])/g, "@bunnery"],
];

/** The `--names` pass over one file's text. */
export function namesText(text: string, _file: string): string {
  return perLine(text, (line) => {
    let out = line;
    for (const [re, to] of NAME_RULES) out = out.replace(re, to);
    return out;
  });
}

/** A whole `bun-<x>` in prose: not part of a path, a key, a scope or a longer name. */
const PROSE_RE = new RegExp(
  `(?<![/@.\\w-])bun-(${P})(?![-/\\w]|:\\S|\\.\\w)`,
  "g",
);

/** A conventional-commit type and its opening parenthesis, just before a scope: `feat(`. */
const COMMIT_SCOPE_RE =
  /\b(?:feat|fix|chore|docs|test|perf|refactor|build|ci|style|revert)(?:\([^)]*,\s*|\()$/;

/** Replaces the prose matches in `segment`, skipping a whole quoted string and the `bun-client` command. */
function proseSegment(segment: string): string {
  return segment.replace(PROSE_RE, (m, name: string, at: number) => {
    const before = segment[at - 1];
    const after = segment[at + m.length];
    if (before && `"'\``.includes(before) && after === before) return m;
    if (
      name === "client" &&
      /^ (?:generate|watch|--?[a-z])/.test(segment.slice(at + m.length))
    )
      return m;
    if (COMMIT_SCOPE_RE.test(segment.slice(0, at))) return m;
    return `@bunnery/${name}`;
  });
}

/** An inline code span in single backticks: its text. */
const CODE_SPAN_RE = /`([^`]+)`/g;

/** A message prefix at the start of an inline code span: `bun-jobs: …`. */
const SPAN_MESSAGE_RE = new RegExp(`^bun-(${P}): `);

/**
 * The prose rule for one line: whole names outside inline code; inside a code
 * span (code, a value, a command) only a quoted message's `bun-<x>: ` prefix,
 * which follows `--messages`.
 */
function proseLine(line: string): string {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(CODE_SPAN_RE)) {
    const at = m.index ?? 0;
    out += proseSegment(line.slice(last, at));
    out += `\`${(m[1] ?? "").replace(SPAN_MESSAGE_RE, "@bunnery/$1: ")}\``;
    last = at + m[0].length;
  }
  return out + proseSegment(line.slice(last));
}

/** A fence line in Markdown or in a JSDoc comment (`* ```ts`). */
const FENCE_RE = /^\s*(?:\*\s*)?(```|~~~)/;

/** Applies `fn` to the lines of `text` that are outside fences and frozen regions and that `pick` accepts. */
function proseLines(
  text: string,
  pick: (line: string) => boolean,
  fn: (line: string) => string,
): string {
  const lines = text.split("\n");
  const frozen = frozenLines(lines);
  let fence: string | undefined;
  return lines
    .map((line, i) => {
      const f = FENCE_RE.exec(line)?.[1];
      if (f) {
        if (!fence) fence = f;
        else if (f === fence) fence = undefined;
        return line;
      }
      if (fence || frozen[i] || !pick(line)) return line;
      return fn(line);
    })
    .join("\n");
}

/** Whether a code line is a whole comment line. */
function isCommentLine(line: string, file: string): boolean {
  const t = line.trimStart();
  if (file.endsWith(".sh")) return t.startsWith("#");
  return t.startsWith("//") || t.startsWith("/*") || t.startsWith("*");
}

/**
 * Quotes a front-matter value that now starts with `@`, which YAML reserves
 * (`title: @bunnery/jobs errors` does not parse; `title: "@bunnery/jobs errors"` does).
 */
function quoteFrontMatter(text: string): string {
  const m = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (!m) return text;
  const front = m[0].replace(
    /^(\w+): (@.*)$/gm,
    (_l, key: string, value: string) => `${key}: ${JSON.stringify(value)}`,
  );
  return front + text.slice(m[0].length);
}

/** The `--prose` pass over one file's text. */
export function proseText(text: string, file: string): string {
  if (/\.mdx?$/.test(file))
    return quoteFrontMatter(proseLines(text, () => true, proseLine));
  if (SITE_REFERENCE_RE.test(file))
    return perLine(text, (line) =>
      line.replace(
        /^(\s*"(?:title|navTitle|description|intro)":\s*")(.*)(",?\s*)$/,
        (_m, a: string, b: string, c: string) => a + proseLine(b) + c,
      ),
    );
  if (/(?:^|\/)package\.json$/.test(file))
    return perLine(text, (line) =>
      line.replace(
        /^(\s*"description":\s*")(.*)(",?\s*)$/,
        (_m, a: string, b: string, c: string) => a + proseSegment(b) + c,
      ),
    );
  const jsx = file.startsWith("site/src/") && file.endsWith(".tsx");
  return proseLines(
    text,
    (line) => isCommentLine(line, file) || (jsx && />[^<>{}]*</.test(line)),
    (line) =>
      isCommentLine(line, file)
        ? proseLine(line)
        : line.replace(
            />([^<>{}]*)</g,
            (_m, inner: string) => `>${proseSegment(inner)}<`,
          ),
  );
}

/** A string literal in `lib/` that begins with `bun-<x>: `. */
const MESSAGE_RE = new RegExp(`(["'\`])bun-(${P}): `, "g");

/** A `Symbol(` or `Symbol.for(` call whose argument is the literal that follows: a key or a description, never a message. */
const SYMBOL_CALL_RE = /\bSymbol(?:\.for)?\(\s*$/;

/** The `--messages` pass over one file's text. */
export function messagesText(text: string, _file: string): string {
  const lines = text.split("\n");
  const frozen = frozenLines(lines);
  return lines
    .map((line, i) => {
      if (frozen[i]) return line;
      return line.replace(
        MESSAGE_RE,
        (m, q: string, name: string, at: number) =>
          SYMBOL_CALL_RE.test(line.slice(0, at)) ||
          (line.slice(0, at).trim() === "" &&
            SYMBOL_CALL_RE.test(lines[i - 1] ?? ""))
            ? m
            : `${q}@bunnery/${name}: `,
      );
    })
    .join("\n");
}

/** Each text pass's function. */
const TRANSFORMS: Record<
  Exclude<Pass, "folders">,
  (text: string, file: string) => string
> = {
  paths: pathsText,
  names: namesText,
  prose: proseText,
  messages: messagesText,
};

/** Applies `passes` (text passes only, each where it is in scope) to `text` as `file`. */
export function applyPasses(
  text: string,
  file: string,
  passes: readonly Pass[],
): string {
  let out = text;
  for (const pass of TEXT_PASSES) {
    if (!passes.includes(pass) || !inScope(pass, file)) continue;
    out = TRANSFORMS[pass as Exclude<Pass, "folders">](out, file);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Markdown anchors

/** GitHub's anchor for a heading's text. */
export function slug(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** A Markdown link with an anchor: `](target#anchor)`. */
const ANCHOR_LINK_RE = /\]\(([^)\s#]*)#([^)\s]+)\)/g;

/** The repository's own file URLs on GitHub, before and after the transfer. */
const REPO_FILE_URL =
  /^https:\/\/github\.com\/(?:kingsloob1\/bun-node|bunnery\/bunnery)\/(?:blob|tree)\/[^/]+\/(.+)$/;

/** A Markdown text's heading anchors in order (deduplicated as GitHub does), and its `id`s. */
function anchorList(text: string): { headings: string[]; ids: string[] } {
  const headings: string[] = [];
  const ids: string[] = [];
  const seen = new Map<string, number>();
  let fence: string | undefined;
  for (const line of text.split("\n")) {
    const f = /^\s*(```|~~~)/.exec(line)?.[1];
    if (f) {
      if (!fence) fence = f;
      else if (f === fence) fence = undefined;
      continue;
    }
    if (fence) continue;
    const h = /^#{1,6}\s(.*)$/.exec(line);
    if (h) {
      let text = (h[1] ?? "").trim();
      const closing = / #+$/.exec(text);
      if (closing) text = text.slice(0, closing.index).trim();
      const s = slug(text);
      const n = seen.get(s) ?? 0;
      seen.set(s, n + 1);
      headings.push(n === 0 ? s : `${s}-${n}`);
    }
    for (const m of line.matchAll(/\b(?:id|name)="([^"]+)"/g))
      if (m[1]) ids.push(m[1]);
  }
  return { headings, ids };
}

/** The anchors a Markdown text defines: its headings' slugs (deduplicated as GitHub does) and its `id`s. */
export function anchorsOf(text: string): Set<string> {
  const { headings, ids } = anchorList(text);
  return new Set([...headings, ...ids]);
}

/** Where a link in `file` to `target` points, as a repository path, or `undefined` for an outside URL. */
function linkTarget(file: string, target: string): string | undefined {
  const url = REPO_FILE_URL.exec(target);
  if (url) return url[1] ?? "";
  if (/^[a-z]+:/.test(target) || target.startsWith("/")) return undefined;
  return target
    ? posix.normalize(posix.join(posix.dirname(file), target))
    : file;
}

/**
 * Follows renamed headings: for each Markdown file whose heading anchors changed
 * from `before` to `after` (same count, so paired in order), rewrites the
 * `#anchor` links to it in every Markdown file of `after`. Returns the files it
 * changed.
 */
export function followAnchors(
  before: ReadonlyMap<string, string>,
  after: Map<string, string>,
): string[] {
  const moved = new Map<string, Map<string, string>>();
  for (const [file, text] of after) {
    if (!/\.mdx?$/.test(file)) continue;
    const old = before.get(file);
    if (old === undefined || old === text) continue;
    const a = anchorList(old).headings;
    const b = anchorList(text).headings;
    if (a.length !== b.length) continue;
    const map = new Map<string, string>();
    a.forEach((x, i) => {
      const y = b[i];
      if (y !== undefined && x !== y) map.set(x, y);
    });
    if (map.size > 0) moved.set(file, map);
  }
  const changed: string[] = [];
  if (moved.size === 0) return changed;
  for (const [file, text] of after) {
    let next: string;
    if (/\.mdx?$/.test(file))
      next = text.replace(
        ANCHOR_LINK_RE,
        (m, target: string, anchor: string) => {
          const to = linkTarget(file, target);
          const map = to === undefined ? undefined : moved.get(to);
          const to2 = map?.get(decodeURIComponent(anchor));
          return to2 === undefined ? m : `](${target}#${to2})`;
        },
      );
    else if (SITE_REFERENCE_RE.test(file))
      next = text.replace(
        /"([^"#\s]+\.md)#([^"\s]+)"/g,
        (m, to: string, anchor: string) => {
          const to2 = moved.get(to)?.get(anchor);
          return to2 === undefined ? m : `"${to}#${to2}"`;
        },
      );
    else continue;
    if (next !== text) {
      after.set(file, next);
      changed.push(file);
    }
  }
  return changed;
}

/** The anchor links in Markdown `files` whose target is a local Markdown file without that anchor. */
export function brokenAnchors(texts: ReadonlyMap<string, string>): Set<string> {
  const anchors = new Map<string, Set<string>>();
  const anchorsFor = (file: string): Set<string> | undefined => {
    if (!anchors.has(file)) {
      const t = texts.get(file);
      if (t === undefined) return undefined;
      anchors.set(file, anchorsOf(t));
    }
    return anchors.get(file);
  };
  const out = new Set<string>();
  for (const [file, text] of texts) {
    if (!file.endsWith(".md")) continue;
    for (const m of text.matchAll(ANCHOR_LINK_RE)) {
      const target = m[1] ?? "";
      const anchor = m[2] ?? "";
      const to = linkTarget(file, target);
      if (to === undefined || !to.endsWith(".md")) continue;
      const set = anchorsFor(to);
      if (set && !set.has(decodeURIComponent(anchor)))
        out.add(`${file} → ${to}#${anchor}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Code fences (the --prose check)

/** The fenced blocks of a Markdown text, in order. */
export function fencesOf(text: string): string[] {
  const out: string[] = [];
  let fence: string | undefined;
  let body: string[] = [];
  for (const line of text.split("\n")) {
    const f = /^\s*(```|~~~)/.exec(line)?.[1];
    if (f && !fence) {
      fence = f;
      body = [];
    } else if (f && f === fence) {
      out.push(body.join("\n"));
      fence = undefined;
    } else if (fence) body.push(line);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Copied files

/** The sets of files that are one file in several places, found by name under `packages/`. */
export function divergentCopies(root: string): string[][] {
  const out: string[][] = [];
  const files = trackedFiles(root);
  for (const name of ["scripts/build-declarations.ts", "tsconfig.build.json"]) {
    const set = files.filter(
      (f) =>
        new RegExp(`^packages/[^/]+/${name.replace(".", "\\.")}$`).test(f) &&
        existsSync(join(root, f)),
    );
    const hashes = new Set(
      set.map((f) =>
        createHash("sha256")
          .update(readFileSync(join(root, f)))
          .digest("hex"),
      ),
    );
    if (hashes.size > 1) out.push(set);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The passes on a repository

/** What one pass did. */
export interface PassResult {
  /** The pass. */
  pass: Pass;
  /** The files it changed (for `folders`, the folders it moved), sorted. */
  changed: string[];
  /** Files a second run would still change: must be empty. */
  notIdempotent: string[];
  /** Whether `bun fmt --list-different` over the changed files was clean afterwards. */
  fmtClean: boolean;
  /** Copied-file sets that differ afterwards: must be empty. */
  divergent: string[][];
  /** Anchor links that resolved before the pass and do not after it: must be empty. */
  newBrokenAnchors: string[];
  /** Markdown files whose fenced code `--prose` changed: must be empty. */
  fenceChanged: string[];
  /** `--folders`: index entries that are not exact renames: must be empty. */
  notExactRenames: string[];
  /** Leftovers for a hand fix: `@kingsleyweb` spellings after `--names`, bare names in messages after `--messages`. */
  byHand: string[];
}

/** An empty result for `pass`. */
function emptyResult(pass: Pass): PassResult {
  return {
    pass,
    changed: [],
    notIdempotent: [],
    fmtClean: true,
    divergent: [],
    newBrokenAnchors: [],
    fenceChanged: [],
    notExactRenames: [],
    byHand: [],
  };
}

/** Whether a result passed its own checks (the hand-fix list is a report, not a failure). */
export function passOk(r: PassResult): boolean {
  return (
    r.notIdempotent.length === 0 &&
    r.fmtClean &&
    r.divergent.length === 0 &&
    r.newBrokenAnchors.length === 0 &&
    r.fenceChanged.length === 0 &&
    r.notExactRenames.length === 0
  );
}

/** Moves the package and example folders with `git mv`, and checks the index holds exact renames. */
export function foldersPass(root: string): PassResult {
  const result = emptyResult("folders");
  const tracked = trackedFiles(root);
  const moves: [string, string][] = [
    ...PACKAGES.map((x): [string, string] => [
      `packages/bun-${x}`,
      `packages/${x}`,
    ]),
    ...EXAMPLES.map((x): [string, string] => [
      `examples/bun-${x}`,
      `examples/${x}`,
    ]),
  ];
  for (const [from, to] of moves) {
    const inside = tracked.filter((f) => f.startsWith(`${from}/`));
    if (inside.length === 0) continue;
    if (!existsSync(join(root, to))) {
      git(root, "mv", from, to);
    } else {
      for (const f of inside) {
        const dest = to + f.slice(from.length);
        mkdirSync(dirname(join(root, dest)), { recursive: true });
        git(root, "mv", f, dest);
      }
    }
    result.changed.push(from);
  }
  if (result.changed.length === 0) return result;
  for (const line of git(
    root,
    "-c",
    "diff.renameLimit=0",
    "diff",
    "--cached",
    "-M",
    "--name-status",
  ).split("\n")) {
    if (line && !line.startsWith("R100\t")) result.notExactRenames.push(line);
  }
  return result;
}

/** Any spelling of the old scope. */
const KINGSLEYWEB_RE =
  /(?<![\w.%+-])@kingsleyweb(?!\.[A-Za-z])|%40kingsleyweb|kingsleyweb(?=[-_]bun-)|kingsleywebbun-|kingsleyweb(?=%2[fF])/g;

/** The `@kingsleyweb` spellings in `text` that are not kept names, as `line: text`. */
function kingsleywebLeft(text: string): string[] {
  const out: string[] = [];
  const lines = text.split("\n");
  const frozen = frozenLines(lines);
  lines.forEach((line, i) => {
    if (frozen[i]) return;
    for (const m of line.matchAll(KINGSLEYWEB_RE)) {
      const rest = line.slice((m.index ?? 0) + m[0].length);
      if (
        new RegExp(`^(?:\\\\?/|%2[fF]|-|_)?bun-(?:${KEPT})${WHOLE}`).test(rest)
      )
        continue;
      if (m[0] === "kingsleywebbun-" && new RegExp(`^(?:${KEPT})`).test(rest))
        continue;
      out.push(`${i + 1}: ${line.trim()}`);
      break;
    }
  });
  return out;
}

/** Runs one text pass over `root` and verifies it. */
export function textPass(
  root: string,
  pass: Exclude<Pass, "folders">,
): PassResult {
  const result = emptyResult(pass);
  const fn = TRANSFORMS[pass];
  const files = trackedFiles(root);
  const before = new Map<string, string>();
  const after = new Map<string, string>();
  for (const f of files) {
    const t = readText(root, f);
    if (t === undefined) continue;
    before.set(f, t);
    after.set(f, inScope(pass, f) ? fn(t, f) : t);
  }
  if (pass === "prose") followAnchors(before, after);
  for (const [f, t] of after) {
    if (t !== before.get(f)) {
      writeFileSync(join(root, f), t);
      result.changed.push(f);
    }
  }
  result.changed.sort();

  const scope = fmtScope(root);
  const toFormat = result.changed.filter((f) => scope.has(f));
  const failed = formatFiles(root, toFormat);
  if (failed.length > 0)
    throw new Error(`bun fmt failed:\n${failed.join("\n")}`);
  result.fmtClean = formatFiles(root, toFormat, true).length === 0;

  for (const f of result.changed) {
    const t = readText(root, f) ?? "";
    after.set(f, t);
    if (fn(t, f) !== t) result.notIdempotent.push(f);
  }
  result.divergent = divergentCopies(root);

  const md = (m: Map<string, string>) =>
    new Map([...m].filter(([f]) => f.endsWith(".md")));
  const was = brokenAnchors(md(before));
  result.newBrokenAnchors = [...brokenAnchors(md(after))]
    .filter((a) => !was.has(a))
    .sort();

  if (pass === "prose") {
    for (const f of result.changed) {
      if (!/\.mdx?$/.test(f)) continue;
      const a = fencesOf(before.get(f) ?? "");
      const b = fencesOf(after.get(f) ?? "");
      if (a.length !== b.length || a.some((x, i) => x !== b[i]))
        result.fenceChanged.push(f);
    }
  }
  if (pass === "names") {
    for (const f of files) {
      if (!inScope("names", f)) continue;
      const t = after.get(f);
      if (t === undefined) continue;
      for (const l of kingsleywebLeft(t)) result.byHand.push(`${f}:${l}`);
    }
  }
  if (pass === "messages") {
    const bare = new RegExp(`["'\`][^"'\`\\n]*\\bbun-(?:${P})(?![-:/\\w])`);
    for (const f of result.changed) {
      (after.get(f) ?? "").split("\n").forEach((l, i) => {
        if (bare.test(l)) result.byHand.push(`${f}:${i + 1}: ${l.trim()}`);
      });
    }
  }
  return result;
}

/** Every quoted `"bun-<x>"` (or `'…'`, `` `…` ``) and `bun-${…}` in code, for sorting into a path piece or a value. */
export function listBare(root: string): string[] {
  const re = new RegExp(`["'\`]bun-(?:${P})["'\`]|bun-\\$\\{|["'\`]bun-["'\`]`);
  const out: string[] = [];
  for (const f of trackedFiles(root)) {
    if (isUntouchable(f) || f.startsWith("docs/plans/")) continue;
    if (!/\.(?:[cm]?[jt]sx?|sh)$/.test(f)) continue;
    const t = readText(root, f);
    if (t === undefined) continue;
    t.split("\n").forEach((l, i) => {
      if (re.test(l)) out.push(`${f}:${i + 1}: ${l.trim()}`);
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// --check

/** Options for {@link check}. */
export interface CheckOptions {
  /**
   * Also fail on a line `--prose` or `--messages` would change. Default: each
   * of the two that `.git-blame-ignore-revs` lists as made (from R2 on, both),
   * so a tree from before R2 is not held to it.
   */
  prose?: boolean;
}

/** Everything a finished rename must not hold, as `file:line: what`. */
export function check(root: string, options: CheckOptions = {}): string[] {
  const out: string[] = [];
  const bunneryBun =
    /@bunnery(?:\\?\/|%2[fF])bun-|bunnery[-_]bun-[a-z]|bunnerybun-/;
  const listed = new Set(renameRevs(root, []).map((r) => r.pass));
  const prosePasses = (["prose", "messages"] as const).filter(
    (pass) => options.prose ?? listed.has(pass),
  );
  for (const f of trackedFiles(root)) {
    if (isUntouchable(f)) continue;
    const t = readText(root, f);
    if (t === undefined) continue;
    if (f !== "docs/releasing.md")
      for (const l of kingsleywebLeft(t)) out.push(`${f}:${l} (old scope)`);
    const lines = t.split("\n");
    const frozen = frozenLines(lines);
    lines.forEach((line, i) => {
      if (frozen[i]) return;
      if (bunneryBun.test(line))
        out.push(`${f}:${i + 1}: ${line.trim()} (@bunnery/bun-)`);
      if (pathsText(line, f) !== line)
        out.push(`${f}:${i + 1}: ${line.trim()} (old path)`);
    });
    if (prosePasses.length > 0) {
      const p = applyPasses(t, f, prosePasses);
      if (p !== t) {
        const a = t.split("\n");
        const b = p.split("\n");
        a.forEach((l, i) => {
          if (l !== b[i]) out.push(`${f}:${i + 1}: ${l.trim()} (prose)`);
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// .git-blame-ignore-revs and --resolve

/** A rename commit listed in `.git-blame-ignore-revs`. */
export interface RenameRev {
  /** The pass the commit made. */
  pass: Pass;
  /** Its full hash. */
  sha: string;
}

/** The rename commits a `.git-blame-ignore-revs` text lists: a hash after a `# rename: --<pass>` line. */
export function parseRenameRevs(text: string): RenameRev[] {
  const out: RenameRev[] = [];
  let label: Pass | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const m = /^#\s*rename:\s*--([a-z]+)/.exec(line);
    if (m) {
      label = (PASSES as readonly string[]).includes(m[1] ?? "")
        ? (m[1] as Pass)
        : undefined;
      continue;
    }
    const sha = /^([0-9a-f]{40})\b/.exec(line)?.[1];
    if (sha && label) out.push({ pass: label, sha });
    if (sha || (line && !line.startsWith("#"))) label = undefined;
  }
  return out;
}

/** The rename commits listed in `root`'s working tree and at each of `refs`. */
export function renameRevs(root: string, refs: readonly string[]): RenameRev[] {
  const texts: string[] = [];
  const p = join(root, ".git-blame-ignore-revs");
  if (existsSync(p)) texts.push(readFileSync(p, "utf8"));
  for (const ref of refs) {
    const r = run(["git", "show", `${ref}:.git-blame-ignore-revs`], root);
    if (r.code === 0) texts.push(r.stdout);
  }
  const seen = new Set<string>();
  return texts
    .flatMap(parseRenameRevs)
    .filter((r) => !seen.has(r.sha) && seen.add(r.sha));
}

/** The passes `ref` has had: those whose listed commit is `ref` or an ancestor of it, in pass order. */
export function passesAt(
  root: string,
  ref: string,
  revs: readonly RenameRev[],
): Pass[] {
  const had = new Set<Pass>();
  for (const r of revs) {
    const a = run(["git", "merge-base", "--is-ancestor", r.sha, ref], root);
    if (a.code === 0) had.add(r.pass);
  }
  return PASSES.filter((p) => had.has(p));
}

/** What `--resolve` did with each conflicted file. */
export interface ResolveResult {
  /** The passes the rebase's target has had, which were applied. */
  passes: Pass[];
  /** Merged in the renamed space (or placed by git at its new path) and staged. */
  resolved: string[];
  /** Left for a hand resolution, with conflict markers where a merge was tried. */
  left: string[];
}

/** One blob of an unmerged index entry, as text. */
function stageText(root: string, sha: string): string {
  return git(root, "cat-file", "blob", sha);
}

/** Settles the conflicts of a rebase stopped on its way over the rename. */
export function resolveConflicts(
  root: string,
  revsFrom = "origin/develop",
): ResolveResult {
  const ontoPath = resolve(
    root,
    git(root, "rev-parse", "--git-path", "rebase-merge/onto").trim(),
  );
  if (!existsSync(ontoPath))
    throw new Error(
      "not in a rebase (no rebase-merge/onto): see the rename recipe in the project guide",
    );
  const onto = readFileSync(ontoPath, "utf8").trim();
  const revs = renameRevs(root, [onto, revsFrom]);
  const passes = passesAt(root, onto, revs);
  if (passes.length === 0) {
    throw new Error(
      `the rebase is onto ${onto.slice(0, 12)}, which holds no rename commit that .git-blame-ignore-revs ` +
        `(here, at the target or at ${revsFrom}) lists under "# rename: --<pass>": ` +
        "--resolve is only for a rebase over the rename",
    );
  }
  const textPasses = passes.filter((p) => p !== "folders");
  const stages = new Map<string, Map<string, string>>();
  for (const line of git(root, "ls-files", "-u", "-z")
    .split("\0")
    .filter(Boolean)) {
    const [meta = "", path = ""] = line.split("\t");
    const [, sha = "", stage = ""] = meta.split(" ");
    if (!stages.has(path)) stages.set(path, new Map());
    stages.get(path)?.set(stage, sha);
  }
  const scope = fmtScope(root);
  const resolved: string[] = [];
  const left: string[] = [];
  for (const [path, s] of [...stages].sort(([a], [b]) => a.localeCompare(b))) {
    const base = s.get("1");
    const ours = s.get("2");
    const theirs = s.get("3");
    const abs = join(root, path);
    if (theirs && !ours && !base) {
      // Added on the replayed side only: git placed it (a new file in a moved folder).
      writeFileSync(
        abs,
        applyPasses(stageText(root, theirs), path, textPasses),
      );
    } else if (base && ours && theirs) {
      const dir = join(
        resolve(root, git(root, "rev-parse", "--git-dir").trim()),
        "rename-resolve",
      );
      mkdirSync(dir, { recursive: true });
      const files = {
        ours: join(dir, "ours"),
        base: join(dir, "base"),
        theirs: join(dir, "theirs"),
      };
      writeFileSync(files.ours, stageText(root, ours));
      writeFileSync(
        files.base,
        applyPasses(stageText(root, base), path, textPasses),
      );
      writeFileSync(
        files.theirs,
        applyPasses(stageText(root, theirs), path, textPasses),
      );
      const m = run(
        [
          "git",
          "merge-file",
          "-p",
          "-L",
          "target",
          "-L",
          "base (renamed)",
          "-L",
          "replayed (renamed)",
          files.ours,
          files.base,
          files.theirs,
        ],
        root,
      );
      writeFileSync(abs, m.stdout);
      if (m.code !== 0) {
        left.push(path);
        continue;
      }
    } else {
      left.push(path);
      continue;
    }
    if (scope.has(path)) formatFiles(root, [path]);
    git(root, "add", "--", path);
    resolved.push(path);
  }
  return { passes, resolved, left };
}

// ---------------------------------------------------------------------------
// The command line

/** Prints a pass's result; returns whether it passed. */
function report(r: PassResult): boolean {
  const verb = r.pass === "folders" ? "moved" : "changed";
  for (const f of r.changed) console.log(`${verb.padEnd(8)} ${f}`);
  console.log(`--${r.pass}: ${r.changed.length} ${verb}`);
  for (const f of r.notIdempotent)
    console.log(`NOT IDEMPOTENT: a second run changes ${f}`);
  if (!r.fmtClean)
    console.log("bun fmt --check is not clean on the changed files");
  for (const s of r.divergent) console.log(`COPIES DIFFER: ${s.join(", ")}`);
  for (const a of r.newBrokenAnchors) console.log(`BROKEN ANCHOR: ${a}`);
  for (const f of r.fenceChanged) console.log(`FENCE CHANGED: ${f}`);
  for (const l of r.notExactRenames) console.log(`NOT AN EXACT RENAME: ${l}`);
  for (const l of r.byHand) console.log(`BY HAND: ${l}`);
  const ok = passOk(r);
  if (ok)
    console.log(
      r.pass === "folders"
        ? "every change is an exact rename"
        : "second run changes nothing; bun fmt clean; copied files identical; no anchor broken",
    );
  return ok;
}

/** The command line. */
export function main(argv: readonly string[]): number {
  const option = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const rootArg = option("--root");
  const cwd = rootArg ? resolve(rootArg) : process.cwd();
  const root = git(cwd, "rev-parse", "--show-toplevel").trim();

  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      "usage: bun scripts/rename.ts [--folders] [--paths] [--names] [--prose] [--messages]\n" +
        "       bun scripts/rename.ts --check [--prose]\n" +
        "       bun scripts/rename.ts --resolve [--revs-from <ref>]\n" +
        "       bun scripts/rename.ts --list-bare\n" +
        "       (all take --root <dir>; with no pass named, the passes .git-blame-ignore-revs lists run)",
    );
    return 0;
  }

  if (argv.includes("--resolve")) {
    const r = resolveConflicts(root, option("--revs-from"));
    console.log(
      `the target has had: ${r.passes.map((p) => `--${p}`).join(" ")}`,
    );
    for (const f of r.resolved) console.log(`resolved  ${f}`);
    for (const f of r.left) console.log(`BY HAND   ${f}`);
    console.log(
      r.left.length > 0
        ? `${r.left.length} file(s) to resolve by hand, then git add them and git rebase --continue`
        : "all conflicts resolved: git rebase --continue",
    );
    return r.left.length > 0 ? 1 : 0;
  }

  if (argv.includes("--check")) {
    const found = check(root, argv.includes("--prose") ? { prose: true } : {});
    for (const f of found) console.log(f);
    console.log(
      found.length > 0
        ? `${found.length} line(s) still to rename`
        : "nothing left to rename",
    );
    return found.length > 0 ? 1 : 0;
  }

  if (argv.includes("--list-bare")) {
    const bare = listBare(root);
    for (const b of bare) console.log(b);
    console.log(`${bare.length} bare "bun-<x>" string(s) to sort`);
    return 0;
  }

  let passes = PASSES.filter((p) => argv.includes(`--${p}`));
  if (passes.length === 0) {
    passes = PASSES.filter((p) =>
      renameRevs(root, []).some((r) => r.pass === p),
    );
    if (passes.length === 0) {
      console.log(
        "no pass named, and .git-blame-ignore-revs lists none: name one (--help)",
      );
      return 1;
    }
    console.log(
      `running the passes .git-blame-ignore-revs lists: ${passes.map((p) => `--${p}`).join(" ")}`,
    );
  }
  let ok = true;
  for (const pass of passes) {
    const r = pass === "folders" ? foldersPass(root) : textPass(root, pass);
    ok = report(r) && ok;
    if (pass === "paths") {
      const bare = listBare(root);
      for (const b of bare) console.log(`SORT: ${b}`);
      console.log(
        `${bare.length} bare "bun-<x>" string(s) in code: change each path piece by hand, leave each value`,
      );
    }
  }
  return ok ? 0 : 1;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
