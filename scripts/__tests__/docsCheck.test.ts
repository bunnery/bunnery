import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  codeBlocks,
  compileSnippets,
  compilerOptionsOf,
  isExcerptOf,
  quoteOf,
} from "../docsCheck";

/**
 * The shared docs checks (`scripts/docsCheck.ts`). @bunnery/jobs' provider docs
 * test their excerpts, snippets and links through it; these cover what the
 * documentation site added: fence attributes, quoting a file or a region,
 * and compiling from a folder the caller names.
 */

const REPO = join(import.meta.dir, "../..");

describe("codeBlocks", () => {
  it("reads the language and the attributes after it", () => {
    const [file, terminal, plain] = codeBlocks(
      "page.mdx",
      [
        '```ts title="server.ts" from="examples/docs/a/b/server.ts" twoslash',
        "const a = 1;",
        "```",
        "",
        '```sh title="Terminal"',
        "bun server.ts",
        "```",
        "",
        "````md",
        "```ts",
        "inside",
        "```",
        "````",
      ].join("\n"),
    );
    expect(file).toMatchObject({
      line: 1,
      lang: "ts",
      title: "server.ts",
      from: "examples/docs/a/b/server.ts",
      code: "const a = 1;",
    });
    expect(file.meta).toContain("twoslash");
    expect(terminal).toMatchObject({ line: 5, lang: "sh", title: "Terminal" });
    expect(terminal.from).toBeUndefined();
    // A longer fence holds a shorter one as text.
    expect(plain).toMatchObject({ lang: "md", code: "```ts\ninside\n```" });
  });

  it("keeps bun-jobs' excerpt marker", () => {
    const [block] = codeBlocks(
      "x.md",
      "<!-- excerpt: some/file.ts -->\n<!-- eslint-skip -->\n```ts\na\n```\n",
    );
    expect(block.excerptOf).toBe("some/file.ts");
  });
});

describe("quoteOf", () => {
  const source = [
    "import x from 'x';",
    "",
    "function f() {",
    "  // #region body",
    "  const a = 1;",
    "  // #region inner",
    "  call(a);",
    "  // #endregion inner",
    "  // #endregion body",
    "}",
    "",
    "",
  ].join("\n");

  it("quotes a whole file without its trailing blank lines", () => {
    expect(quoteOf(source)).toBe(source.replace(/\n+$/, ""));
  });

  it("quotes a region, dedented, without other markers", () => {
    expect(quoteOf(source, "body")).toBe("const a = 1;\ncall(a);");
    expect(quoteOf(source, "inner")).toBe("call(a);");
  });

  it("answers undefined for a region that is not there", () => {
    expect(quoteOf(source, "missing")).toBeUndefined();
    // A name that only starts like one is not it.
    expect(quoteOf(source, "bod")).toBeUndefined();
  });
});

describe("isExcerptOf", () => {
  it("finds consecutive lines, and only those", () => {
    const source = "const a = 1;\n  if (a) {\n    call(a);\n  }\n";
    expect(isExcerptOf("if (a) {\n  call(a);\n}", source)).toBe(true);
    expect(isExcerptOf("if (a) {\n  call(b);\n}", source)).toBe(false);
  });
});

describe("compileSnippets", () => {
  const options = compilerOptionsOf(join(REPO, "scripts/tsconfig.json"));
  const dir = join(REPO, "scripts/__snippets__");

  it("compiles each ts block that quotes nothing, and names the Markdown line", () => {
    const blocks = codeBlocks(
      "guide.mdx",
      [
        "```ts",
        'import { join } from "node:path";',
        'export const a: string = join("a", "b");',
        "```",
        "",
        "```ts",
        "export const b: number = 'two';",
        "```",
        "",
        '```ts from="examples/docs/x.ts"',
        "this is not compiled: its file is",
        "```",
        "",
        "```js",
        "this is not compiled either",
        "```",
      ].join("\n"),
    );
    const problems = compileSnippets(blocks, { options, dir });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toStartWith("guide.mdx:7: TS2322");
  }, 60_000);

  it("compiles each block as a module of its own", () => {
    const blocks = codeBlocks(
      "guide.mdx",
      "```ts\nconst a = 1;\n```\n\n```ts\nconst a = 'one';\n```\n",
    );
    expect(compileSnippets(blocks, { options, dir })).toEqual([]);
  }, 60_000);
});
