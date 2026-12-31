import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { beforeAll, describe, expect, it } from "bun:test";
import type { EntryExports } from "../build-skill";
import {
  absoluteLinks,
  MARKERS,
  packageExports,
  renderAll,
  SKILL_DIR,
  SITE_URL,
  skillPackages,
  STALE_FIX,
  staleReferences,
  summarised,
} from "../build-skill";
import type { CodeBlock } from "../docsCheck";
import { isCommandShim } from "../lib/shim";
import {
  codeBlocks,
  compileSnippets,
  compilerOptionsOf,
  PLAN_CITATION,
  planCitations,
} from "../docsCheck";
import {
  citationCount,
  citationProblems,
  frontmatterProblems,
  handWritten,
  importProblems,
  linkProblems,
  manifestProblems,
  nameProblems,
} from "../skillCheck";

/**
 * The bunnery agent skill (`plugins/bunnery/`) stays true to the packages:
 * its frontmatter is valid, every import it shows exists, its TypeScript
 * compiles against the workspace, its generated reference files are fresh,
 * its links lead somewhere, and it cites no plan and no 3.x name. Each check
 * runs on the real files and, as its negative control, on a planted mistake
 * it must report.
 */

const REPO = join(import.meta.dir, "../..");
const PLUGIN = join(REPO, "plugins/bunnery");

/** Every file of the plugin, from the repository root. */
const pluginFiles = (readdirSync(PLUGIN, { recursive: true }) as string[])
  .map((file) => `plugins/bunnery/${file}`)
  .filter((file) => /\.(?:md|json)$/.test(file))
  .sort();
/** The skill's Markdown files, from the repository root. */
const skillFiles = pluginFiles.filter(
  (file) => file.startsWith(`${SKILL_DIR}/`) && file.endsWith(".md"),
);
const read = (file: string) => readFileSync(join(REPO, file), "utf8");

/** The text of a skill file a person wrote: a reference file's generated regions blanked. */
const handText = (file: string) =>
  file.includes("/references/") ? handWritten(read(file)) : read(file);

let exports: Map<string, EntryExports>;
let rendered: Map<string, string>;

beforeAll(() => {
  exports = packageExports(REPO);
  rendered = renderAll(REPO, exports);
}, 60_000);

const block = (code: string, lang = "ts"): CodeBlock => ({
  file: "planted.md",
  line: 1,
  lang,
  meta: "",
  code,
});

describe("the skill's files", () => {
  it("are where the plugin layout puts them", () => {
    expect(skillFiles).toContain(`${SKILL_DIR}/SKILL.md`);
    expect(pluginFiles).toContain("plugins/bunnery/README.md");
    expect(pluginFiles).toContain("plugins/bunnery/.claude-plugin/plugin.json");
    // One reference file per published package with something to import:
    // a command shim (a bin and no exports) has none.
    const packages = readdirSync(join(REPO, "packages"))
      .filter(
        (dir) =>
          !isCommandShim(
            JSON.parse(
              readFileSync(join(REPO, "packages", dir, "package.json"), "utf8"),
            ) as Record<string, never>,
          ),
      )
      .sort();
    expect(
      skillFiles
        .filter((file) => file.includes("/references/"))
        .map((file) => file.replace(/^.*\/references\/|\.md$/g, "")),
    ).toEqual(packages);
  });
});

describe("skillPackages", () => {
  it("leaves out a command shim, and takes it back once it has exports", () => {
    const repo = join(
      REPO,
      "..",
      "_scratch",
      "bunnery",
      `skill-shim-${process.pid}`,
    );
    const write = (dir: string, manifest: object) => {
      mkdirSync(join(repo, "packages", dir), { recursive: true });
      writeFileSync(
        join(repo, "packages", dir, "package.json"),
        JSON.stringify(manifest),
      );
    };
    try {
      write("lib", {
        name: "@bunnery/lib",
        exports: { ".": "./lib/index.ts" },
      });
      write("create-x", { name: "create-x", bin: { "create-x": "./cli.ts" } });
      expect(skillPackages(repo).map(({ dir }) => dir)).toEqual(["lib"]);
      // The negative control: with exports it is a package, and needs a file.
      write("create-x", {
        name: "create-x",
        bin: { "create-x": "./cli.ts" },
        exports: { ".": "./lib/index.ts" },
      });
      expect(skillPackages(repo).map(({ dir }) => dir)).toEqual([
        "create-x",
        "lib",
      ]);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("SKILL.md's frontmatter", () => {
  it("is valid", () => {
    expect(
      frontmatterProblems(read(`${SKILL_DIR}/SKILL.md`), "bunnery"),
    ).toEqual([]);
  });

  it("reports each kind of mistake (negative control)", () => {
    const skill = (front: string, body = "# x\n") =>
      `---\n${front}\n---\n${body}`;
    const ok = "description: Builds things. Use when building things.";
    expect(frontmatterProblems("# no frontmatter\n", "a")).toHaveLength(1);
    expect(frontmatterProblems(skill(`name: a\n${ok}`), "a")).toEqual([]);
    for (const [front, dir] of [
      [`name: Bunnery\n${ok}`, "Bunnery"], // uppercase
      [`name: -a\n${ok}`, "-a"], // a leading hyphen
      [`name: a--b\n${ok}`, "a--b"], // two hyphens
      [`name: claude-helper\n${ok}`, "claude-helper"], // a reserved word
      [`name: a\n${ok}`, "b"], // not its folder's name
      [`name: ${"a".repeat(65)}\n${ok}`, "a".repeat(65)], // too long
      ["name: a\ndescription: ''", "a"], // empty description
      [`name: a\ndescription: ${"x ".repeat(520)}Use when x.`, "a"], // too long
      ["name: a\ndescription: Builds <b>things</b>. Use when x.", "a"], // XML
      ["name: a\ndescription: I build things. Use when x.", "a"], // first person
      ["name: a\ndescription: Builds things.", "a"], // no "when"
      [`name: a\n${ok}\nversion: 1`, "a"], // a field the format does not define
    ] as const)
      expect(frontmatterProblems(skill(front), dir).length).toBeGreaterThan(0);
    expect(
      frontmatterProblems(skill(`name: a\n${ok}`, "x\n".repeat(500)), "a"),
    ).toHaveLength(1);
  });
});

describe("imports in the skill's code", () => {
  it("name entries and exports that exist", () => {
    const blocks = skillFiles.flatMap((file) => codeBlocks(file, read(file)));
    expect(blocks.length).toBeGreaterThan(20);
    expect(importProblems(blocks, exports)).toEqual([]);
  });

  it("reports a missing entry, a missing name and a type imported as a value (negative control)", () => {
    expect(
      importProblems(
        [
          block('import { BunHttpAdapter } from "@bunnery/common";'),
          block(
            'import type { RouterErrorMiddlewareHandler } from "@bunnery/common";',
          ),
          block('export { createCache } from "@bunnery/cache";'),
        ],
        exports,
      ),
    ).toEqual([]);
    const problems = importProblems(
      [
        block('import { x } from "@bunnery/common/nowhere";'),
        block('import { NotAThing } from "@bunnery/common";'),
        block(
          'import { RouterErrorMiddlewareHandler } from "@bunnery/common";',
        ),
        block('export { nothingHere } from "@bunnery/jobs";'),
        block('let a: import("@bunnery/cache").Nope;'),
      ],
      exports,
    );
    expect(problems).toHaveLength(5);
    expect(problems[0]).toContain("is not an entry");
    expect(problems[1]).toContain("does not export NotAThing");
    expect(problems[2]).toContain("import type");
  });
});

describe("the skill's TypeScript", () => {
  // `types: ["bun"]`, as a Bun app's own tsconfig has: a block that imports
  // only a browser-safe package (@bunnery/contract) would otherwise reach no
  // Bun declarations, and `bun:test` would not resolve.
  const options = () => ({
    ...compilerOptionsOf(join(REPO, "examples/docs/tsconfig.json")),
    types: ["bun"],
  });
  const dir = join(REPO, "examples/docs/__skill__");

  it("compiles against the workspace, every hand-written ts block", () => {
    const blocks = skillFiles.flatMap((file) =>
      codeBlocks(file, handText(file)),
    );
    expect(
      blocks.filter((one) => one.lang === "ts" || one.lang === "tsx").length,
    ).toBeGreaterThan(10);
    expect(compileSnippets(blocks, { options: options(), dir })).toEqual([]);
  }, 120_000);

  it("reports a block that does not compile (negative control)", () => {
    const problems = compileSnippets(
      [
        block(
          'import { BunHttpAdapter } from "@bunnery/common";\nconst app = new BunHttpAdapter();\napp.get("/u/:id", (req) => req.params.nope);',
        ),
      ],
      { options: options(), dir },
    );
    expect(problems.join("\n")).toContain("TS2339");
  }, 120_000);
});

describe("the skill's tests", () => {
  /**
   * Runs `blocks` as test files with `bun test`, from `examples/docs`, whose
   * tsconfig has the decorator options (Bun reads them from the working
   * directory), in a folder of its own that is removed afterwards. Answers
   * the exit code and the output.
   */
  async function runTests(blocks: readonly CodeBlock[]) {
    const cwd = join(REPO, "examples/docs");
    const name = `__skill_run_${process.pid}_${Date.now()}__`;
    mkdirSync(join(cwd, name));
    try {
      blocks.forEach((one, index) =>
        writeFileSync(join(cwd, name, `block-${index}.test.ts`), one.code),
      );
      const env = { ...process.env };
      for (const key of ["AGENT", "CLAUDECODE", "REPL_ID"]) delete env[key];
      const child = Bun.spawn(["bun", "test", `./${name}`], {
        cwd,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [output, errors] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { code: await child.exited, output: output + errors };
    } finally {
      rmSync(join(cwd, name), { recursive: true, force: true });
    }
  }

  it("pass, every hand-written block that is a bun:test file", async () => {
    const tests = skillFiles
      .flatMap((file) => codeBlocks(file, handText(file)))
      .filter(
        (one) => one.lang === "ts" && one.code.includes('from "bun:test"'),
      );
    expect(tests.length).toBeGreaterThanOrEqual(10);
    const run = await runTests(tests);
    expect(run.output).toContain(" 0 fail");
    expect(run.code).toBe(0);
  }, 180_000);

  it("report a block whose test fails (negative control)", async () => {
    const run = await runTests([
      block(
        'import { expect, test } from "bun:test";\ntest("planted", () => {\n  expect(1).toBe(2);\n});',
      ),
    ]);
    expect(run.code).not.toBe(0);
    expect(run.output).toContain("1 fail");
  }, 60_000);
});

describe("the generated reference files", () => {
  it("are fresh (`bun scripts/build-skill.ts` rewrites them)", () => {
    expect(staleReferences(REPO, rendered)).toEqual([]);
  });

  it("are reported stale when the package moves on (negative control)", () => {
    const [path, text] = [...rendered][0];
    const moved = new Map(rendered).set(
      path,
      text.replace(
        MARKERS.generatedEnd,
        `- a new export\n${MARKERS.generatedEnd}`,
      ),
    );
    expect(staleReferences(REPO, moved)).toEqual([
      `${path} is stale: ${STALE_FIX}`,
    ]);
    expect(STALE_FIX).toContain("bun scripts/build-skill.ts");
  });

  it("state the long README tables in short (nest's compatibility table)", () => {
    const nest = read(`${SKILL_DIR}/references/nest.md`);
    expect(nest).toContain("#### Compatibility: Nest 11 and 12");
    expect(nest).not.toContain("| Behaviour | 11.1 |");
  });

  it("replace only the subsection a summary names (negative control)", () => {
    const section = [
      "## A",
      "keep",
      "### Long table",
      "| a | b |",
      "#### Nested in it",
      "gone too",
      "### Next",
      "kept",
    ];
    expect(summarised(section, { "long-table": ["In short."] })).toEqual([
      "## A",
      "keep",
      "### Long table",
      "",
      "In short.",
      "",
      "### Next",
      "kept",
    ]);
    expect(summarised(section, { "no-such-heading": ["x"] })).toEqual(section);
  });

  it("each list its contents and keep the hand-written part between the markers", () => {
    for (const file of skillFiles.filter((one) =>
      one.includes("/references/"),
    )) {
      const text = read(file);
      expect(text).toContain("## Contents");
      expect(handWritten(text)).toContain("## How it works");
      expect(handWritten(text)).toContain("## Pitfalls");
      expect(handWritten(text)).not.toContain("(hand-written)");
    }
  });
});

describe("the references' source citations", () => {
  const references = skillFiles.filter((file) => file.includes("/references/"));
  const packageOf = (file: string) =>
    `packages/${file.slice(file.lastIndexOf("/") + 1, -".md".length)}`;
  const exists = (path: string) => existsSync(join(REPO, path));

  it("name files that exist, and each reference cites its source", () => {
    for (const file of references) {
      const text = handText(file);
      expect(citationProblems(text, file, packageOf(file), exists)).toEqual([]);
      expect(citationCount(text)).toBeGreaterThanOrEqual(3);
    }
  });

  it("report a cited file that does not exist, but not one inside a code block (negative control)", () => {
    const text = [
      "It lives in `lib/BunHttpAdapter.ts` and `lib/nope.ts`.",
      "See `packages/jobs/lib/gone.ts`.",
      "```ts",
      "// `lib/also-gone.ts` in a comment",
      "```",
    ].join("\n");
    expect(
      citationProblems(text, "planted.md", "packages/common", exists),
    ).toEqual([
      "planted.md:1: cites lib/nope.ts, which does not exist",
      "planted.md:2: cites packages/jobs/lib/gone.ts, which does not exist",
    ]);
    expect(citationCount("no citation here")).toBe(0);
  });
});

describe("the skill's links", () => {
  const published = new Set(
    JSON.parse(read("site/published.json")) as string[],
  );
  const files = new Set(skillFiles.map((file) => relative(SKILL_DIR, file)));

  it("lead to a file of the skill or a live page, one level deep", () => {
    const problems = skillFiles.flatMap((file) =>
      linkProblems(handText(file), {
        file: relative(SKILL_DIR, file),
        files,
        published,
      }),
    );
    expect(problems).toEqual([]);
    // The generated part links only to live pages, too.
    expect(
      skillFiles
        .filter((file) => file.includes("/references/"))
        .flatMap((file) =>
          linkProblems(read(file), {
            file: relative(SKILL_DIR, file),
            files,
            published,
          }),
        ),
    ).toEqual([]);
  });

  it("lead to the README while a new package's pages are not live", () => {
    const line =
      "[site](https://bunnery.kingsleyweb.net/new/), [a](#a), [b](#b)";
    const pages = new Map([["a", "/new/a/"]]);
    const readme = "packages/new/README.md";
    const github = `https://github.com/bunnery/bunnery/blob/develop/${readme}`;
    expect(absoluteLinks([line], readme, pages, ["/new/", "/new/a/"])).toEqual([
      `[site](https://bunnery.kingsleyweb.net/new/), [a](https://bunnery.kingsleyweb.net/new/a.md), [b](${github}#b)`,
    ]);
    expect(absoluteLinks([line], readme, new Map(), [])).toEqual([
      `[site](${github}), [a](${github}#a), [b](${github}#b)`,
    ]);
  });

  it("report a missing file, a dead page and a nested reference (negative control)", () => {
    const problems = linkProblems(
      [
        "[ok](references/common.md) [ok](#here)",
        `[ok](${SITE_URL}/common/quick-start.md) [ok](${SITE_URL}/llms.txt)`,
        "[missing](references/nowhere.md)",
        `[dead](${SITE_URL}/common/no-such-page.md)`,
        "[outside](../../README.md)",
      ].join("\n"),
      { file: "SKILL.md", files, published },
    );
    expect(problems).toHaveLength(3);
    expect(
      linkProblems("[nested](jobs.md)", {
        file: "references/common.md",
        files,
        published,
      }),
    ).toHaveLength(1);
  });
});

describe("the skill's words", () => {
  const texts = pluginFiles.map((file) => [file, read(file)] as const);

  it("cite no plan", () => {
    expect(
      texts.flatMap(([file, text]) =>
        planCitations(text, PLAN_CITATION).map((line) => `${file}:${line}`),
      ),
    ).toEqual([]);
  });

  it("use no 3.x name, and nothing the rename would change", () => {
    expect(texts.flatMap(([file, text]) => nameProblems(text, file))).toEqual(
      [],
    );
  });

  it("report a plan citation and an old name (negative control)", () => {
    expect(
      planCitations("see plan §3.5\nas PR-C1 did\nplain text", PLAN_CITATION),
    ).toHaveLength(2);
    const file = `${SKILL_DIR}/SKILL.md`;
    expect(nameProblems("use @bunnery/common", file)).toEqual([]);
    expect(nameProblems("bun add @kingsleyweb/bun-common", file)).not.toEqual(
      [],
    );
    expect(nameProblems("import x from '@bunnery/bun-jobs'", file)).not.toEqual(
      [],
    );
    expect(nameProblems("The bun-jobs queue runs it.", file)).not.toEqual([]);
  });
});

describe("the plugin's manifests", () => {
  const marketplace = JSON.parse(read(".claude-plugin/marketplace.json"));
  const plugin = JSON.parse(read("plugins/bunnery/.claude-plugin/plugin.json"));
  const version = (JSON.parse(read("lerna.json")) as { version: string })
    .version;

  it("agree with each other and with the packages' version", () => {
    expect(
      manifestProblems(REPO, marketplace, plugin, "plugins/bunnery", version),
    ).toEqual([]);
  });

  it("report a renamed plugin, a wrong source and a stale version (negative control)", () => {
    expect(
      manifestProblems(
        REPO,
        {
          name: "bunnery",
          owner: { name: "x" },
          plugins: [{ name: "other", source: "./plugins/bunnery" }],
        },
        plugin,
        "plugins/bunnery",
        version,
      ),
    ).toHaveLength(1);
    expect(
      manifestProblems(
        REPO,
        { name: "bunnery", owner: { name: "x" }, plugins: [] },
        { ...plugin, version: "0.0.1" },
        "plugins/bunnery",
        version,
      ),
    ).toHaveLength(2);
    expect(
      manifestProblems(
        REPO,
        {
          name: "bunnery",
          owner: { name: "x" },
          plugins: [{ name: "bunnery", source: "./plugins/nowhere" }],
        },
        plugin,
        "plugins/nowhere",
        version,
      ).join("\n"),
    ).toContain("holds no .claude-plugin/plugin.json");
  });
});

/**
 * The HTML tags `markdown` writes outside code: fences, inline code spans
 * (which may run over a line break), comments and autolinks left out. The
 * site renders a skill file's Markdown, so a tag quoted in prose (a
 * parser's message) becomes an element and the page loses the text.
 */
function rawTags(markdown: string): string[] {
  const prose = markdown
    .replaceAll(/^(```|~~~)[\s\S]+?^\1/gm, "")
    .replaceAll(/(`+)(?!`)[\s\S]+?(?<!`)\1(?!`)/g, "")
    .replaceAll(/<!--[\s\S]*?-->/g, "")
    .replaceAll(/<[a-z][\w+.-]*:[^<>\s]*>/gi, "");
  return [...prose.matchAll(/<\/?[a-z][\w-]*(?:[\s/][^<>]*)?>/gi)].map(
    (match) => match[0],
  );
}

describe("the skill's prose", () => {
  it("quotes every tag in code, so the site renders it as text", () => {
    const found = skillFiles.flatMap((file) =>
      rawTags(read(file)).map((tag) => `${file}: ${tag}`),
    );
    expect(found).toEqual([]);
  });

  it("finds a tag quoted in prose, and not one in code (negative control)", () => {
    expect(
      rawTags(
        'fails to parse ("The tag\n  <id> has no </id>"). See <https://example.com>.',
      ),
    ).toEqual(["<id>", "</id>"]);
    expect(
      rawTags(
        "fails to parse\n  (`The tag <id> has no </id>`), or `a\n<b>` over a line.\n\n```html\n<div></div>\n```\n<!-- BEGIN x -->",
      ),
    ).toEqual([]);
  });
});
