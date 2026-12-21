#!/usr/bin/env bun
/**
 * Whether a branch's changes reached the documentation people and agents read.
 *
 * ```bash
 * bun scripts/docsSync.ts                      # this branch, uncommitted work included, against origin/develop
 * bun scripts/docsSync.ts --base <ref> [--head <ref>]
 * bun scripts/docsSync.ts --note "Skill-note: jobs: the wording of one sentence"
 * ```
 *
 * Two rules, for each published package:
 *
 * 1. Its code changed (`lib/`, and `app/` for the UIs; comments do not count),
 *    so its README did too.
 * 2. Its README changed, so the hand-written part of its skill reference file
 *    did too. `build-skill.ts --check` compares only the generated parts, and
 *    stays clean when a new behaviour never reached the skill.
 *
 * The site's reference pages and `llms.txt` files are built from the READMEs,
 * and its build fails on a README section no page names, so rule 1 covers them.
 *
 * A change that needs neither says why in a commit message of the branch, one
 * line per package, `Readme-note: <package>: <reason>` or
 * `Skill-note: <package>: <reason>`. Before the commit exists, the same line
 * goes in `--note` or in `DOCS_NOTES` (one per line), which the test reads.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import ts from "typescript";
import { SKILL_DIR, skillPackages } from "./build-skill";
import { handWritten } from "./skillCheck";

const REPO = join(import.meta.dir, "..");

/** The branch every change is compared with. */
export const DEFAULT_BASE = "origin/develop";

/** The shortest reason a note may give. */
const REASON_MIN_LENGTH = 15;

/** What changed in one package. */
export interface PackageChange {
  /** Its folder under `packages/`. */
  dir: string;
  /** Its source files whose code changed, comments aside. */
  code: string[];
  /** Whether its README changed. */
  readme: boolean;
  /** Whether the hand-written part of its skill reference file changed. */
  skill: boolean;
}

/** The reasons given for leaving a document alone, by package. */
export interface DocsNotes {
  /** Reasons a code change needs no README change. */
  readme: Map<string, string>;
  /** Reasons a README change needs no skill change. */
  skill: Map<string, string>;
  /** Notes that cannot be used, each with why. */
  problems: string[];
}

/** Runs git in `repo` and returns its output, or `undefined` when it fails. */
function git(repo: string, ...args: string[]): string | undefined {
  const run = Bun.spawnSync(["git", ...args], {
    cwd: repo,
    stdout: "pipe",
    stderr: "ignore",
  });
  return run.exitCode === 0 ? run.stdout.toString() : undefined;
}

/** `text` with every run of white space as one space. */
const words = (text: string): string => text.replace(/\s+/g, " ").trim();

/** `source`'s tokens, without comments and white space. */
export function codeOf(source: string, tsx = false): string {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    /* skipTrivia */ true,
    tsx ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard,
    source,
  );
  const tokens: string[] = [];
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken)
    tokens.push(scanner.getTokenText());
  return tokens.join("\n");
}

/** Reads the notes out of `text`: commit messages, or lines given by hand. */
export function parseNotes(text: string, dirs: readonly string[]): DocsNotes {
  const notes: DocsNotes = {
    readme: new Map(),
    skill: new Map(),
    problems: [],
  };
  for (const line of text.split("\n")) {
    const match = /^(readme|skill)-note:(.*)$/i.exec(line.trim());
    if (!match) continue;
    const [, kind, rest] = match;
    const colon = rest.indexOf(":");
    const dir = rest.slice(0, Math.max(colon, 0)).trim();
    const reason = rest.slice(colon + 1).trim();
    if (!dirs.includes(dir))
      notes.problems.push(
        `"${line.trim()}" names no package: write "${kind}-note: <package>: <reason>"`,
      );
    else if (reason.length < REASON_MIN_LENGTH)
      notes.problems.push(`"${line.trim()}" gives no reason`);
    else notes[kind.toLowerCase() as "readme" | "skill"].set(dir, reason);
  }
  return notes;
}

/** What the changes still owe, one line each. */
export function syncProblems(
  changes: readonly PackageChange[],
  notes: DocsNotes,
): string[] {
  const problems = [...notes.problems];
  for (const { dir, code, readme, skill } of changes) {
    if (code.length > 0 && !readme && !notes.readme.has(dir))
      problems.push(
        `packages/${dir}: the code changed (${code.slice(0, 3).join(", ")}${code.length > 3 ? `, and ${code.length - 3} more` : ""}) and its README did not. Describe the change in packages/${dir}/README.md, or say why not in the commit message: "Readme-note: ${dir}: <reason>".`,
      );
    if (readme && !skill && !notes.skill.has(dir))
      problems.push(
        `packages/${dir}: the README changed and the skill's own guidance did not. Update "How it works", "Pitfalls" or "Testing" in ${SKILL_DIR}/references/${dir}.md, or say why not in the commit message: "Skill-note: ${dir}: <reason>".`,
      );
  }
  return problems;
}

/** What {@link readBranch} found. */
export interface Branch {
  /** Every package with a change. */
  changes: PackageChange[];
  /** The branch's commit messages. */
  messages: string;
}

/**
 * The branch's changes since it left `base`: up to the commit `head`, or, when
 * it is not given, to the working tree, untracked files included. `undefined`
 * when `repo` is no git checkout or does not know `base`.
 */
export function readBranch(
  repo: string,
  dirs: readonly string[],
  base: string = DEFAULT_BASE,
  head?: string,
): Branch | undefined {
  const from = git(repo, "merge-base", base, head ?? "HEAD")?.trim();
  if (!from) return undefined;
  const range = head === undefined ? [from] : [from, head];
  const listed =
    (git(repo, "diff", "--name-only", "--no-renames", ...range) ?? "") +
    (head === undefined
      ? (git(repo, "ls-files", "--others", "--exclude-standard") ?? "")
      : "");
  const files = listed.split("\n").filter(Boolean);
  const before = (path: string): string =>
    git(repo, "show", `${from}:${path}`) ?? "";
  const after = (path: string): string => {
    if (head !== undefined) return git(repo, "show", `${head}:${path}`) ?? "";
    const full = join(repo, path);
    return existsSync(full) ? readFileSync(full, "utf8") : "";
  };
  const changed = (path: string, read: (text: string) => string): boolean =>
    files.includes(path) && read(before(path)) !== read(after(path));

  const changes = dirs
    .map((dir): PackageChange => {
      const source = new RegExp(`^packages/${dir}/(?:lib|app)/.+\\.tsx?$`);
      return {
        dir,
        code: files
          .filter(
            (path) =>
              source.test(path) &&
              changed(path, (text) => codeOf(text, path.endsWith("x"))),
          )
          .map((path) => path.slice(`packages/${dir}/`.length)),
        readme: changed(`packages/${dir}/README.md`, words),
        skill: changed(`${SKILL_DIR}/references/${dir}.md`, (text) =>
          words(handWritten(text)),
        ),
      };
    })
    .filter(({ code, readme, skill }) => code.length > 0 || readme || skill);
  const messages =
    git(repo, "log", "--format=%B", `${from}..${head ?? "HEAD"}`) ?? "";
  return { changes, messages };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: DEFAULT_BASE },
      head: { type: "string" },
      note: { type: "string", multiple: true, default: [] },
    },
  });
  const dirs = skillPackages().map(({ dir }) => dir);
  const branch = readBranch(REPO, dirs, values.base, values.head);
  if (!branch) {
    console.error(`docsSync: git does not know "${values.base}" here`);
    process.exit(2);
  }
  const given = [branch.messages, process.env.DOCS_NOTES ?? "", ...values.note];
  const notes = parseNotes(given.join("\n"), dirs);
  const problems = syncProblems(branch.changes, notes);
  for (const problem of problems) console.error(`- ${problem}`);
  for (const [kind, map] of [
    ["README", notes.readme],
    ["skill", notes.skill],
  ] as const)
    for (const [dir, reason] of map)
      console.log(`${dir}: no ${kind} change, because: ${reason}`);
  if (problems.length > 0) process.exit(1);
  console.log(
    `docsSync: in step (${branch.changes.map(({ dir }) => dir).join(", ") || "no package changed"})`,
  );
}
