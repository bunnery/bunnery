import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";
import {
  anchorsOf,
  applyPasses,
  brokenAnchors,
  check,
  fencesOf,
  followAnchors,
  foldersPass,
  inScope,
  main,
  messagesText,
  namesText,
  parseRenameRevs,
  passesAt,
  passOk,
  pathsText,
  proseText,
  resolveConflicts,
  slug,
  textPass,
} from "../rename";

const scratch = mkdtempSync(join(tmpdir(), "rename-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
  const p = Bun.spawnSync(
    [
      "git",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      ...args,
    ],
    {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, GIT_EDITOR: "true" },
    },
  );
  if (p.exitCode !== 0 && !args.includes("rebase"))
    throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString() + p.stderr.toString();
}

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

function read(root: string, file: string): string {
  return readFileSync(join(root, file), "utf8");
}

/** Runs `main` quietly, returning its exit status. */
function quiet(argv: string[]): number {
  const log = console.log;
  console.log = () => {};
  try {
    return main(argv);
  } finally {
    console.log = log;
  }
}

describe("--paths", () => {
  it("renames whole package and example folder paths only", () => {
    expect(pathsText("see packages/bun-jobs/lib/x.ts", "README.md")).toBe(
      "see packages/jobs/lib/x.ts",
    );
    expect(pathsText("`examples/bun-ui/jobs`", "a.md")).toBe(
      "`examples/ui/jobs`",
    );
    // Not whole: a longer name, and a folder that never existed.
    expect(pathsText("packages/bun-jobs-ui/app", "a.md")).toBe(
      "packages/bun-jobs-ui/app",
    );
    expect(pathsText("examples/bun-client/x", "a.md")).toBe(
      "examples/bun-client/x",
    );
    // The held plan's package moves with the map.
    expect(pathsText("packages/bun-views", "a.md")).toBe("packages/views");
    // Escaped in a regex literal.
    expect(pathsText(String.raw`/^packages\/bun-sql: /`, "a.ts")).toBe(
      String.raw`/^packages\/sql: /`,
    );
  });

  it("renames a relative ../bun-<x> only when it reaches a moved folder", () => {
    expect(
      pathsText(
        `import { h } from "../../bun-common/__tests__/helpers";`,
        "packages/nest/__tests__/a.test.ts",
      ),
    ).toBe(`import { h } from "../../common/__tests__/helpers";`);
    expect(
      pathsText("[x](../../bun-jobs/README.md)", "examples/ui/jobs/README.md"),
    ).toBe("[x](../../jobs/README.md)");
    // A plan folder of the same name does not move.
    expect(
      pathsText(
        "[ui](../bun-ui/README.md)",
        "docs/plans/bun-security/README.md",
      ),
    ).toBe("[ui](../bun-ui/README.md)");
    // The worktree convention and the checkout's name are machine names.
    expect(pathsText("../bun-node-rename", "CLAUDE.md")).toBe(
      "../bun-node-rename",
    );
  });

  it("never touches a frozen map region", () => {
    const text =
      "packages/bun-jobs\n<!-- rename-map:begin -->\n| packages/bun-jobs | packages/jobs |\n<!-- rename-map:end -->\npackages/bun-ui\n";
    expect(pathsText(text, "a.md")).toBe(
      "packages/jobs\n<!-- rename-map:begin -->\n| packages/bun-jobs | packages/jobs |\n<!-- rename-map:end -->\npackages/ui\n",
    );
  });
});

describe("--names", () => {
  it("maps the condition, the names and their subpaths", () => {
    expect(
      namesText(
        `"@kingsleyweb/source": "./lib/index.ts", from "@kingsleyweb/bun-jobs/api/contract";`,
        "a.ts",
      ),
    ).toBe(
      `"@bunnery/source": "./lib/index.ts", from "@bunnery/jobs/api/contract";`,
    );
    expect(namesText("`@kingsleyweb/bun-views`", "a.md")).toBe(
      "`@bunnery/views`",
    );
    expect(
      namesText(`Symbol.for("@kingsleyweb/bun-common.logger")`, "a.ts"),
    ).toBe(`Symbol.for("@bunnery/common.logger")`);
  });

  it("leaves the kept names and the company", () => {
    const kept = [
      "@kingsleyweb/bun-jobs-ui",
      "@kingsleyweb/bun-api-docs-ui",
      "@kingsleyweb/bun-security-ui",
      "@kingsleyweb/bun-otel",
      "kingsleyweb.net",
      "kingsleyweb.vscode-bun-lint",
      "someone@kingsleyweb.net",
    ].join(" ");
    expect(namesText(kept, "a.md")).toBe(kept);
  });

  it("maps the other spellings", () => {
    expect(namesText(String.raw`/@kingsleyweb\/bun-common/`, "a.ts")).toBe(
      String.raw`/@bunnery\/common/`,
    );
    expect(namesText("kingsleyweb-bun-jobs-3.5.1.tgz", "a.md")).toBe(
      "bunnery-jobs-3.5.1.tgz",
    );
    expect(namesText("consumer-peers-kingsleyweb_bun-sql/x", "a.ts")).toBe(
      "consumer-peers-bunnery_sql/x",
    );
    expect(
      namesText("(#live-invalidation-kingsleywebbun-commonlive)", "a.md"),
    ).toBe("(#live-invalidation-bunnerycommonlive)");
    expect(
      namesText("%40kingsleyweb%2Fbun-ui and %40kingsleyweb%20bun", "a"),
    ).toBe("%40bunnery%2Fui and %40bunnery%20bun");
    expect(namesText(`"@kingsleyweb/" and \`@kingsleyweb/*\``, "a.ts")).toBe(
      `"@bunnery/" and \`@bunnery/*\``,
    );
  });

  it("leaves an alternation for a hand fix rather than guess", () => {
    const alt = String.raw`/^@kingsleyweb\/bun-(?:jobs|cache)/`;
    expect(namesText(alt, "a.ts")).toBe(alt);
  });

  it("gives the same anchor a renamed heading gets", () => {
    const heading = "## Live invalidation (`@kingsleyweb/bun-common/live`)";
    expect(slug(heading.slice(3))).toBe(
      "live-invalidation-kingsleywebbun-commonlive",
    );
    expect(slug(namesText(heading, "a.md").slice(3))).toBe(
      namesText("live-invalidation-kingsleywebbun-commonlive", "a.md"),
    );
  });

  it("is not applied to records or to the release guide", () => {
    expect(inScope("names", "CHANGELOG.md")).toBe(false);
    expect(inScope("names", "docs/plans/x/evidence/a.ts")).toBe(false);
    expect(inScope("names", "docs/plans/rename-bunnery/README.md")).toBe(false);
    expect(inScope("names", "docs/releasing.md")).toBe(false);
    expect(inScope("paths", "docs/releasing.md")).toBe(true);
    expect(inScope("names", "bun.lock")).toBe(false);
    expect(inScope("names", "docs/plans/bun-ui/README.md")).toBe(true);
  });
});

describe("--prose", () => {
  it("renames a whole name in prose, and skips values, keys and longer names", () => {
    const md = [
      "bun-jobs runs on bun-common.",
      "The `bun-jobs` package, `bun-jobs:queue` and bun-jobs-ui stay.",
      "packages/jobs and @bunnery/jobs and the bun_jobs_ table stay.",
      "Run `bun-client generate`; bun-security: refused.",
      "```ts",
      "// bun-jobs inside a fence stays",
      "```",
    ].join("\n");
    expect(proseText(md, "README.md")).toBe(
      [
        "@bunnery/jobs runs on @bunnery/common.",
        "The `bun-jobs` package, `bun-jobs:queue` and bun-jobs-ui stay.",
        "packages/jobs and @bunnery/jobs and the bun_jobs_ table stay.",
        "Run `bun-client generate`; @bunnery/security: refused.",
        "```ts",
        "// bun-jobs inside a fence stays",
        "```",
      ].join("\n"),
    );
  });

  it("changes comment lines in code, never code", () => {
    const ts = `// bun-jobs runs it\nconst name = "bun-jobs";\n * the bun-cache driver\n`;
    expect(proseText(ts, "packages/jobs/lib/a.ts")).toBe(
      `// @bunnery/jobs runs it\nconst name = "bun-jobs";\n * the @bunnery/cache driver\n`,
    );
    expect(
      proseText(
        `  "description": "Queues for bun-common",\n`,
        "packages/jobs/package.json",
      ),
    ).toBe(`  "description": "Queues for @bunnery/common",\n`);
  });

  it("stays out of the plans (except their index), the release history and benchmark results", () => {
    expect(inScope("prose", "docs/plans/bun-ui/README.md")).toBe(false);
    expect(inScope("prose", "docs/plans/README.md")).toBe(true);
    expect(inScope("prose", "docs/releasing.md")).toBe(false);
    expect(inScope("prose", "benchmarks/results/scenarios-wrk.md")).toBe(false);
    expect(inScope("prose", "benchmarks/README.md")).toBe(true);
  });

  it("leaves inline code alone, except a quoted message's prefix", () => {
    expect(
      proseText(
        "The `bun-jobs.v1` protocol, `servers.ts bun-nest`, `bun-security: refused` and bun-jobs.v1 stay; bun-jobs ends a sentence. Not `bun-jobs`.",
        "README.md",
      ),
    ).toBe(
      "The `bun-jobs.v1` protocol, `servers.ts bun-nest`, `@bunnery/security: refused` and bun-jobs.v1 stay; @bunnery/jobs ends a sentence. Not `bun-jobs`.",
    );
    expect(proseText("// see `bun-ui.theme` in bun-ui\n", "a.ts")).toBe(
      "// see `bun-ui.theme` in @bunnery/ui\n",
    );
  });

  it("quotes a front-matter value that now starts with @, as YAML needs", () => {
    const mdx =
      "---\ntitle: bun-jobs errors\ndescription: Queues with bun-jobs.\n---\n\nbun-jobs: hello\n";
    const out = proseText(mdx, "site/content/jobs/mistakes.mdx");
    expect(out).toBe(
      '---\ntitle: "@bunnery/jobs errors"\ndescription: Queues with @bunnery/jobs.\n---\n\n@bunnery/jobs: hello\n',
    );
    expect(Bun.YAML.parse(out.split("---\n")[1] ?? "")).toEqual({
      title: "@bunnery/jobs errors",
      description: "Queues with @bunnery/jobs.",
    });
    expect(proseText(out, "site/content/jobs/mistakes.mdx")).toBe(out);
  });

  it("keeps commit scopes and the bun-client command", () => {
    expect(
      proseText(
        "Use feat(bun-jobs) or fix(bun-ui, bun-common); run bun-client watch, then bun-client --help, for bun-client.",
        "README.md",
      ),
    ).toBe(
      "Use feat(bun-jobs) or fix(bun-ui, bun-common); run bun-client watch, then bun-client --help, for @bunnery/client.",
    );
  });

  it("reads fences for the fence check", () => {
    expect(fencesOf("a\n```ts\nx\ny\n```\nb\n~~~\nz\n~~~\n")).toEqual([
      "x\ny",
      "z",
    ]);
  });
});

describe("--messages", () => {
  it("prefixes messages, never keys", () => {
    expect(
      messagesText(
        `throw new Error("bun-security: refused"); const k = "bun-jobs:canary"; \`bun-ui: \${x}\``,
        "packages/security/lib/a.ts",
      ),
    ).toBe(
      `throw new Error("@bunnery/security: refused"); const k = "bun-jobs:canary"; \`@bunnery/ui: \${x}\``,
    );
    expect(
      messagesText(
        `const a = Symbol("bun-jobs: data check");\nconst b = Symbol.for(\n  "bun-jobs: FileDriver gate",\n);\nfail("bun-jobs: refused");\n`,
        "packages/jobs/lib/a.ts",
      ),
    ).toBe(
      `const a = Symbol("bun-jobs: data check");\nconst b = Symbol.for(\n  "bun-jobs: FileDriver gate",\n);\nfail("@bunnery/jobs: refused");\n`,
    );
    expect(inScope("messages", "packages/security/lib/a.ts")).toBe(true);
    expect(inScope("messages", "packages/security/__tests__/a.test.ts")).toBe(
      false,
    );
  });
});

describe("anchors", () => {
  it("finds headings (deduplicated) and ids, and links that miss them", () => {
    const a = anchorsOf(
      '# A\n## A\n```\n# not a heading\n```\n<a id="x"></a>\n',
    );
    expect([...a].sort()).toEqual(["a", "a-1", "x"]);
    const broken = brokenAnchors(
      new Map([
        ["docs/a.md", "# Title\n[ok](#title) [bad](#nope) [x](b.md#there)\n"],
        ["docs/b.md", "## There\n"],
      ]),
    );
    expect([...broken]).toEqual(["docs/a.md → docs/a.md#nope"]);
  });
});

describe("following renamed headings", () => {
  it("rewrites #anchor links to a heading the pass renamed, in its file and in others", () => {
    const before = new Map([
      [
        "docs/a.md",
        "# Title\n## bun-jobs examples\n[here](#bun-jobs-examples)\n",
      ],
      [
        "docs/b.md",
        "[there](a.md#bun-jobs-examples) [title](a.md#title) [out](https://example.com/x#bun-jobs-examples)\n",
      ],
      ["site/c.mdx", "[mdx](../docs/a.md#bun-jobs-examples)\n"],
    ]);
    const after = new Map(
      [...before].map(([f, t]) => [f, proseText(t, f)] as [string, string]),
    );
    expect(followAnchors(before, after).sort()).toEqual([
      "docs/a.md",
      "docs/b.md",
      "site/c.mdx",
    ]);
    expect(after.get("docs/a.md")).toBe(
      "# Title\n## @bunnery/jobs examples\n[here](#bunneryjobs-examples)\n",
    );
    expect(after.get("docs/b.md")).toBe(
      "[there](a.md#bunneryjobs-examples) [title](a.md#title) [out](https://example.com/x#bun-jobs-examples)\n",
    );
    expect(after.get("site/c.mdx")).toBe(
      "[mdx](../docs/a.md#bunneryjobs-examples)\n",
    );
    expect(brokenAnchors(after)).toEqual(new Set());
  });

  it("follows them in the site's reference pages, whose text fields are prose", () => {
    const ref = [
      "[",
      "  {",
      '    "description": "Put bun-security in front of `Bun.serve`.",',
      '    "from": ["packages/security/README.md#a-bun-common-adapter"]',
      "  }",
      "]",
      "",
    ].join("\n");
    const before = new Map([
      ["packages/security/README.md", "## A bun-common adapter\n"],
      ["site/content/security/reference.json", ref],
    ]);
    const after = new Map(
      [...before].map(([f, t]) => [f, proseText(t, f)] as [string, string]),
    );
    followAnchors(before, after);
    expect(after.get("site/content/security/reference.json")).toBe(
      ref
        .replace("Put bun-security", "Put @bunnery/security")
        .replace("#a-bun-common-adapter", "#a-bunnerycommon-adapter"),
    );
  });

  it("leaves the links alone when nothing was renamed (the negative control)", () => {
    const before = new Map([["docs/a.md", "## bun-jobs\n[x](#bun-jobs)\n"]]);
    const after = new Map(before);
    expect(followAnchors(before, after)).toEqual([]);
    const renamed = new Map([
      ["docs/a.md", "## @bunnery/jobs\n[x](#bun-jobs)\n"],
    ]);
    expect([...brokenAnchors(renamed)]).toEqual([
      "docs/a.md → docs/a.md#bun-jobs",
    ]);
  });
});

describe(".git-blame-ignore-revs", () => {
  it("reads labelled rename commits only", () => {
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const c = "c".repeat(40);
    expect(
      parseRenameRevs(
        `# the reformat\n${c}\n# rename: --folders\n${a}\n# rename: --names\n${b} # names\n${c}\n`,
      ),
    ).toEqual([
      { pass: "folders", sha: a },
      { pass: "names", sha: b },
    ]);
  });
});

/** The files of a small repository before the rename: two packages, an example, a plan, a record. */
const BEFORE: Record<string, string> = {
  "bunfig.toml": `[fmt]\nignorePatterns = ["**/*.md"]\n`,
  "package.json": `${JSON.stringify(
    {
      name: "repo",
      private: true,
      workspaces: ["packages/bun-common", "packages/bun-jobs"],
    },
    null,
    2,
  )}\n`,
  "packages/bun-common/package.json": `${JSON.stringify(
    {
      name: "@kingsleyweb/bun-common",
      exports: {
        ".": {
          "@kingsleyweb/source": "./lib/index.ts",
          default: "./lib/index.ts",
        },
      },
    },
    null,
    2,
  )}\n`,
  "packages/bun-common/lib/index.ts":
    "export const common = 1;\nexport const other = 2;\n",
  "packages/bun-common/README.md": "# @kingsleyweb/bun-common\n\nThe base.\n",
  "packages/bun-jobs/lib/index.ts": `import { common } from "@kingsleyweb/bun-common";\n\nexport const jobs = common + 1;\n\nexport const label = "jobs";\n\nexport const more = 2;\n`,
  "packages/bun-jobs/README.md": [
    "# @kingsleyweb/bun-jobs",
    "",
    "Built on [`@kingsleyweb/bun-common`](../bun-common/README.md); see",
    "[the API](#kingsleywebbun-jobsapi).",
    "",
    "## `@kingsleyweb/bun-jobs/api`",
    "",
    "The API.",
    "",
  ].join("\n"),
  "examples/bun-jobs/01.ts": `import { jobs } from "@kingsleyweb/bun-jobs";\n\nconsole.log(jobs);\n`,
  "docs/plans/thing/README.md":
    "The plan reads packages/bun-jobs/lib/index.ts and @kingsleyweb/bun-jobs. bun-jobs stays here.\n",
  "docs/plans/thing/evidence/run.sh":
    "cd packages/bun-jobs && echo @kingsleyweb/bun-jobs\n",
  "CHANGELOG.md": "## 3.5.0\n\n- @kingsleyweb/bun-jobs: packages/bun-jobs\n",
};

/**
 * The deadline of a test that builds and rebases a repository. Each runs git
 * as a process 15 to 70 times (the rebase recipe 67), about 10 ms each on a
 * quiet machine; under load a process start costs far more, and the rebase
 * test passed bun:test's 5 s (0.6 s quiet). Several times the loaded figure.
 */
const GIT_REPOSITORY_MS = 30_000;

/** A repository at `name` with {@link BEFORE} committed on `develop`. */
function repo(name: string): string {
  const root = join(scratch, name);
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "develop");
  for (const [f, t] of Object.entries(BEFORE)) write(root, f, t);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

/** Runs the R1 passes on `root`'s develop, one commit each, then lists them. Returns the commits. */
function renameDevelop(
  root: string,
): Record<"folders" | "paths" | "names", string> {
  const folders = foldersPass(root);
  expect(passOk(folders)).toBe(true);
  git(root, "commit", "-q", "-m", "rename: --folders");
  const foldersSha = git(root, "rev-parse", "HEAD").trim();

  const paths = textPass(root, "paths");
  expect(passOk(paths)).toBe(true);
  git(root, "commit", "-qam", "rename: --paths");
  const pathsSha = git(root, "rev-parse", "HEAD").trim();

  const names = textPass(root, "names");
  expect(passOk(names)).toBe(true);
  expect(names.byHand).toEqual([]);
  git(root, "commit", "-qam", "rename: --names");
  const namesSha = git(root, "rev-parse", "HEAD").trim();

  write(
    root,
    ".git-blame-ignore-revs",
    `# rename: --folders\n${foldersSha}\n# rename: --paths\n${pathsSha}\n# rename: --names\n${namesSha}\n`,
  );
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "list the rename");
  return { folders: foldersSha, paths: pathsSha, names: namesSha };
}

describe("the passes on a repository", () => {
  it(
    "moves folders as exact renames, then renames paths and names, idempotently",
    () => {
      const root = repo("passes");
      renameDevelop(root);
      expect(existsSync(join(root, "packages/bun-jobs"))).toBe(false);
      expect(read(root, "packages/jobs/lib/index.ts")).toContain(
        `from "@bunnery/common"`,
      );
      expect(read(root, "packages/common/package.json")).toContain(
        `"@bunnery/source"`,
      );
      expect(read(root, "package.json")).toContain(`"packages/jobs"`);
      expect(read(root, "packages/jobs/README.md")).toBe(
        [
          "# @bunnery/jobs",
          "",
          "Built on [`@bunnery/common`](../common/README.md); see",
          "[the API](#bunneryjobsapi).",
          "",
          "## `@bunnery/jobs/api`",
          "",
          "The API.",
          "",
        ].join("\n"),
      );
      // Plans get paths and names, but their prose stays; records stay whole.
      expect(read(root, "docs/plans/thing/README.md")).toBe(
        "The plan reads packages/jobs/lib/index.ts and @bunnery/jobs. bun-jobs stays here.\n",
      );
      expect(read(root, "docs/plans/thing/evidence/run.sh")).toBe(
        BEFORE["docs/plans/thing/evidence/run.sh"] ?? "",
      );
      expect(read(root, "CHANGELOG.md")).toBe(BEFORE["CHANGELOG.md"] ?? "");
      // Running everything again changes nothing.
      expect(quiet(["--root", root])).toBe(0);
      expect(git(root, "status", "--porcelain")).toBe("");
      expect(check(root)).toEqual([]);
    },
    GIT_REPOSITORY_MS,
  );

  it(
    "--check finds what is left (negative controls)",
    () => {
      const root = repo("check");
      renameDevelop(root);
      write(
        root,
        "packages/jobs/lib/late.ts",
        `import "@kingsleyweb/bun-common";\n`,
      );
      write(
        root,
        "packages/jobs/lib/bad.ts",
        `import "@bunnery/bun-common";\n`,
      );
      write(root, "examples/jobs/README.md", "Run packages/bun-jobs/x.\n");
      git(root, "add", "-A");
      const found = check(root);
      expect(found).toEqual([
        "examples/jobs/README.md:1: Run packages/bun-jobs/x. (old path)",
        `packages/jobs/lib/bad.ts:1: import "@bunnery/bun-common"; (@bunnery/bun-)`,
        `packages/jobs/lib/late.ts:1: import "@kingsleyweb/bun-common"; (old scope)`,
      ]);
      expect(quiet(["--root", root, "--check"])).toBe(1);
      // Prose is checked when asked, or once the blame list names the prose pass (R2).
      expect(
        check(root, { prose: true }).some((l) => l.endsWith("(prose)")),
      ).toBe(false);
      write(root, "packages/jobs/README.md", "Uses bun-common.\n");
      expect(check(root, { prose: true })).toContain(
        "packages/jobs/README.md:1: Uses bun-common. (prose)",
      );
      expect(check(root).some((l) => l.endsWith("(prose)"))).toBe(false);
      const head = git(root, "rev-parse", "HEAD").trim();
      write(
        root,
        ".git-blame-ignore-revs",
        `${read(root, ".git-blame-ignore-revs")}# rename: --prose\n${head}\n# rename: --messages\n${head}\n`,
      );
      expect(check(root)).toContain(
        "packages/jobs/README.md:1: Uses bun-common. (prose)",
      );
      // A README's former-name note is a record: no pass and no check touches it.
      write(
        root,
        "packages/jobs/README.md",
        "# @bunnery/jobs\n\n> Formerly `@kingsleyweb/bun-jobs` (3.x and earlier).\n",
      );
      expect(
        check(root).filter((l) => l.startsWith("packages/jobs/README.md")),
      ).toEqual([]);
      expect(
        applyPasses(
          read(root, "packages/jobs/README.md"),
          "packages/jobs/README.md",
          ["paths", "names", "prose"],
        ),
      ).toBe(read(root, "packages/jobs/README.md"));
      write(
        root,
        "packages/jobs/README.md",
        "Formerly `@kingsleyweb/bun-jobs`, and more.\n",
      );
      expect(check(root)).toContain(
        "packages/jobs/README.md:1: Formerly `@kingsleyweb/bun-jobs`, and more. (old scope)",
      );
      write(root, "packages/jobs/README.md", "Uses bun-common.\n");
      expect(check(root, { prose: false })).not.toContain(
        "packages/jobs/README.md:1: Uses bun-common. (prose)",
      );
    },
    GIT_REPOSITORY_MS,
  );

  it(
    "rebases a branch written before the rename with the recipe",
    () => {
      const root = repo("rebase");
      const base = git(root, "rev-parse", "HEAD").trim();

      // A branch written before the rename.
      git(root, "checkout", "-q", "-b", "feat");
      // 1. Edits a file that moves.
      write(
        root,
        "packages/bun-jobs/lib/index.ts",
        `${BEFORE["packages/bun-jobs/lib/index.ts"]}\nexport const added = 3;\n`,
      );
      // 2. Adds a file in a moved folder, with an old import.
      write(
        root,
        "packages/bun-jobs/lib/new.ts",
        `import { other } from "@kingsleyweb/bun-common";\n\nexport const fresh = other;\n`,
      );
      // 3. Adds a README line naming the old package.
      write(
        root,
        "packages/bun-jobs/README.md",
        `${BEFORE["packages/bun-jobs/README.md"]}Install @kingsleyweb/bun-jobs.\n`,
      );
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "feature");
      // 4. Changes a line the names commit also changes.
      write(
        root,
        "packages/bun-jobs/lib/index.ts",
        read(root, "packages/bun-jobs/lib/index.ts").replace(
          "import { common } from",
          "import { common, other } from",
        ),
      );
      git(root, "commit", "-qam", "use other");

      // develop renames, then moves on with a hand edit in the same file.
      git(root, "checkout", "-q", "develop");
      const revs = renameDevelop(root);
      write(
        root,
        "packages/jobs/lib/index.ts",
        read(root, "packages/jobs/lib/index.ts").replace(
          `"jobs"`,
          `"the jobs"`,
        ),
      );
      git(root, "commit", "-qam", "a later change on develop");

      git(root, "checkout", "-q", "feat");
      // Step 1: onto the commit before the folders (here, the base itself).
      git(root, "rebase", `${revs.folders}^`);
      expect(git(root, "rev-parse", `${revs.folders}^`).trim()).toBe(base);

      // Step 2: onto the folders commit; the new file stops once.
      const out = git(root, "rebase", revs.folders);
      expect(out).toContain("CONFLICT (file location)");
      const r1 = resolveConflicts(root, "develop");
      expect(r1.passes).toEqual(["folders"]);
      expect(r1.resolved).toEqual(["packages/jobs/lib/new.ts"]);
      expect(r1.left).toEqual([]);
      git(root, "rebase", "--continue");
      expect(existsSync(join(root, "packages/bun-jobs"))).toBe(false);

      // Step 3: onto develop, resolving at each stop.
      let step = git(root, "rebase", "develop");
      let stops = 0;
      while (step.includes("CONFLICT")) {
        stops++;
        const r = resolveConflicts(root, "develop");
        expect(r.passes).toEqual(["folders", "paths", "names"]);
        expect(r.left).toEqual([]);
        step = git(root, "rebase", "--continue");
      }
      expect(stops).toBe(1);

      // Step 4: convert the lines the branch added, check, commit.
      expect(quiet(["--root", root])).toBe(0);
      expect(check(root)).toEqual([]);
      git(root, "commit", "-qam", "chore: rename to @bunnery");

      expect(read(root, "packages/jobs/lib/index.ts")).toBe(
        `import { common, other } from "@bunnery/common";\n\nexport const jobs = common + 1;\n\nexport const label = "the jobs";\n\nexport const more = 2;\n\nexport const added = 3;\n`,
      );
      expect(read(root, "packages/jobs/lib/new.ts")).toBe(
        `import { other } from "@bunnery/common";\n\nexport const fresh = other;\n`,
      );
      expect(read(root, "packages/jobs/README.md")).toEndWith(
        "Install @bunnery/jobs.\n",
      );
      // History follows the move.
      const log = git(
        root,
        "log",
        "--follow",
        "--format=%s",
        "--",
        "packages/jobs/lib/index.ts",
      );
      expect(log).toContain("feature");
      expect(log).toContain("base");
      expect(git(root, "status", "--porcelain")).toBe("");
    },
    GIT_REPOSITORY_MS,
  );

  it(
    "--resolve refuses a rebase that is not over the rename",
    () => {
      const root = repo("refuse");
      git(root, "checkout", "-q", "-b", "feat");
      write(root, "packages/bun-jobs/lib/index.ts", "export const jobs = 0;\n");
      git(root, "commit", "-qam", "feat");
      git(root, "checkout", "-q", "develop");
      write(root, "packages/bun-jobs/lib/index.ts", "export const jobs = 9;\n");
      git(root, "commit", "-qam", "dev");
      git(root, "checkout", "-q", "feat");
      expect(git(root, "rebase", "develop")).toContain("CONFLICT");
      expect(() => resolveConflicts(root, "develop")).toThrow(
        /holds no rename commit/,
      );
      expect(passesAt(root, "develop", [])).toEqual([]);
      git(root, "rebase", "--abort");
    },
    GIT_REPOSITORY_MS,
  );
});

describe("the repository", () => {
  it("has nothing left to rename (bun scripts/rename.ts --check)", () => {
    expect(check(join(import.meta.dir, "..", ".."))).toEqual([]);
  }, 60_000);
});
