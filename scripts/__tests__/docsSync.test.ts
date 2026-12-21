import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { MARKERS, REPO, SKILL_DIR, skillPackages } from "../build-skill";
import type { PackageChange } from "../docsSync";
import { codeOf, parseNotes, readBranch, syncProblems } from "../docsSync";

const DIRS = ["jobs", "nest"];
const NONE = parseNotes("", DIRS);

/** A package's change, nothing changed unless given. */
const change = (over: Partial<PackageChange>): PackageChange => ({
  dir: "jobs",
  code: [],
  readme: false,
  skill: false,
  ...over,
});

describe("syncProblems", () => {
  it("fails a code change without a README change", () => {
    const [problem, ...rest] = syncProblems(
      [change({ code: ["lib/queue.ts"] })],
      NONE,
    );
    expect(problem).toContain("lib/queue.ts");
    expect(problem).toContain('"Readme-note: jobs: <reason>"');
    expect(rest).toEqual([]);
  });

  it("fails a README change without a skill change", () => {
    const [problem, ...rest] = syncProblems([change({ readme: true })], NONE);
    expect(problem).toContain(`${SKILL_DIR}/references/jobs.md`);
    expect(problem).toContain('"Skill-note: jobs: <reason>"');
    expect(rest).toEqual([]);
  });

  it("passes code, README and skill changed together, and a skill change alone", () => {
    const all = change({ code: ["lib/a.ts"], readme: true, skill: true });
    expect(syncProblems([all, change({ skill: true })], NONE)).toEqual([]);
  });

  it("takes a reason for its own package and its own document only", () => {
    const readme = change({ readme: true });
    const reason = "the wording of one sentence";
    const problems = (note: string) =>
      syncProblems([readme], parseNotes(note, DIRS));
    expect(problems(`Skill-note: jobs: ${reason}`)).toEqual([]);
    expect(problems(`Skill-note: nest: ${reason}`)).toHaveLength(1);
    expect(problems(`Readme-note: jobs: ${reason}`)).toHaveLength(1);
  });
});

describe("parseNotes", () => {
  it("reads the notes among a commit message's other lines", () => {
    const notes = parseNotes(
      "fix(jobs): a thing\n\nBody.\n\nReadme-note: jobs: a test helper: internal\nskill-note: nest: only a table was reflowed",
      DIRS,
    );
    expect([...notes.readme]).toEqual([["jobs", "a test helper: internal"]]);
    expect([...notes.skill]).toEqual([["nest", "only a table was reflowed"]]);
    expect(notes.problems).toEqual([]);
  });

  it("refuses a note without a reason, or without a known package", () => {
    const notes = parseNotes(
      "Skill-note: jobs:\nSkill-note: jobs: n/a\nSkill-note: queue: a long enough reason\nReadme-note: nothing to say here",
      DIRS,
    );
    expect(notes.problems).toHaveLength(4);
    expect(syncProblems([], notes)).toEqual(notes.problems);
    expect(notes.skill.size + notes.readme.size).toBe(0);
  });
});

describe("codeOf", () => {
  it("ignores comments and layout, and nothing else", () => {
    const code = codeOf("export const a = 1; // one");
    expect(codeOf("/** Doc. */\nexport const a\n  = 1;")).toBe(code);
    expect(codeOf("export const a = 2;")).not.toBe(code);
    expect(codeOf("interface A { b?: string }")).not.toBe(
      codeOf("interface A { b: string }"),
    );
    expect(codeOf('const u = "http://a"')).not.toBe(
      codeOf('const u = "http://b"'),
    );
  });
});

describe("readBranch", () => {
  let repo: string;

  /** Runs git in the fixture, signing and hooks off. */
  const git = (...args: string[]) => {
    const run = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repo, stderr: "pipe" },
    );
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  };
  /** Writes a file of the fixture. */
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  /** A skill reference file with `guidance` and `generated` text. */
  const skill = (guidance: string, generated: string) =>
    `# jobs\n\n## Pitfalls\n\n${guidance}\n\n${MARKERS.generatedStart}\n${generated}\n${MARKERS.generatedEnd}\n`;
  /** The changes of the fixture's branch. */
  const changes = (head?: string) =>
    readBranch(repo, DIRS, "base", head)?.changes;

  const SKILL = `${SKILL_DIR}/references/jobs.md`;

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "docs-sync-"));
    git("init", "-q", "-b", "base");
    write("packages/jobs/lib/a.ts", "export const a = 1;\n");
    write("packages/jobs/README.md", "# jobs\n\nOne.\n");
    write(SKILL, skill("Old.", "old"));
    git("add", "-A");
    git("commit", "-qm", "base");
    git("checkout", "-qb", "work");
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it("reads uncommitted, untracked and committed changes alike", () => {
    expect(changes()).toEqual([]);

    write("packages/jobs/lib/a.ts", "// Why.\nexport const a = 1;\n");
    write("packages/jobs/README.md", "# jobs\n\nOne.\n\n");
    write(SKILL, skill("Old.", "new"));
    // A comment, white space and the generated part are not changes.
    expect(changes()).toEqual([]);

    write("packages/jobs/lib/new.ts", "export const b = 1;\n");
    write("packages/jobs/__tests__/a.test.ts", "export {};\n");
    write("packages/jobs/README.md", "# jobs\n\nTwo.\n");
    const wanted = [change({ code: ["lib/new.ts"], readme: true })];
    expect(changes()).toEqual(wanted);

    git("add", "-A");
    git("commit", "-qm", "work\n\nSkill-note: jobs: a reason that is given");
    expect(changes()).toEqual(wanted);
    expect(changes("HEAD")).toEqual(wanted);
    expect(readBranch(repo, DIRS, "base")?.messages).toContain("Skill-note");

    write(SKILL, skill("New.", "new"));
    expect(changes()).toEqual([{ ...wanted[0], skill: true }]);
    expect(changes("HEAD")).toEqual(wanted);
  });

  it("says when git does not know the base", () => {
    expect(readBranch(repo, DIRS, "no-such-branch")).toBeUndefined();
  });
});

const dirs = skillPackages().map(({ dir }) => dir);
const branch = readBranch(REPO, dirs);

describe("this branch", () => {
  // A copy without git, or a clone without origin/develop, has no branch to read.
  it.skipIf(!branch)(
    "changed no package without its README and its skill",
    () => {
      const { changes, messages } = branch!;
      const notes = `${messages}\n${process.env.DOCS_NOTES ?? ""}`;
      expect(syncProblems(changes, parseNotes(notes, dirs))).toEqual([]);
    },
  );
});
