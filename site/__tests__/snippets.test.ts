/** The same-text, types and nothing-untested checks: they pass the site, and fail what they should. */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { defaultRoot } from "../src/pages";
import { checkPage, checkSnippets, REPO, unshown } from "../src/snippets";

const QUICK = "site/content/security/quick-start.mdx";
const SERVER = "examples/docs/security/quick-start/server.ts";
const page = await Bun.file(join(REPO, QUICK)).text();
const read = (path: string) =>
  existsSync(join(REPO, path))
    ? readFileSync(join(REPO, path), "utf8")
    : undefined;

const root = Bun.env.DOCS_PAGES_DIR ?? defaultRoot(REPO);
await mkdir(root, { recursive: true });
const scratch = await mkdtemp(join(root, "snippets-test-"));
afterAll(() => rm(scratch, { recursive: true, force: true }));

describe("the site's pages", () => {
  test("show their files exactly, and their other code compiles", async () => {
    const report = await checkSnippets();
    expect(report.problems).toEqual([]);
    expect(report.quoted).toBeGreaterThanOrEqual(7);
    expect(report.compiled).toBeGreaterThanOrEqual(1);
  }, 120_000);
});

describe("same text", () => {
  test("a page that drifts from its file fails, and --write puts the file back", () => {
    const drifted = page.replace("limit: 3,", "limit: 4,");
    expect(drifted).not.toBe(page);
    // The block's opening line: the page moves as its prose changes.
    const fence =
      page.split("\n").findIndex((line) => line.includes(`from="${SERVER}"`)) +
      1;
    const check = checkPage(QUICK, drifted, read);
    expect(check.problems).toHaveLength(1);
    expect(check.problems[0]).toStartWith(
      `${QUICK}:${fence}: differs from ${SERVER}: at its line 10 the page has "        limit: 4,", the file "        limit: 3,"`,
    );
    expect(check.text).toBe(page);
  });

  test("a file that drifts from its page fails", () => {
    const check = checkPage(QUICK, page, (path) =>
      path === SERVER ? read(path)!.replace("Welcome!", "Hello!") : read(path),
    );
    expect(check.problems).toEqual([
      expect.stringContaining(`differs from ${SERVER}: at its line 20`),
    ]);
  });

  test("a block or a line added or removed fails", () => {
    const longer = page.replace(
      // eslint-disable-next-line no-template-curly-in-string -- a page's code, not a template
      "console.log(`Listening on ${server.url}`);\n",
      // eslint-disable-next-line no-template-curly-in-string -- a page's code, not a template
      'console.log(`Listening on ${server.url}`);\nconsole.log("extra");\n',
    );
    expect(checkPage(QUICK, longer, read).problems[0]).toContain(
      'the page has "console.log(\\"extra\\");", the file nothing',
    );
    expect(checkPage(QUICK, longer, read).text).toBe(page);
  });

  test("from must name a file under examples/, or a page", () => {
    const block = (from: string) =>
      checkPage("p.mdx", `\`\`\`ts from="${from}"\nx\n\`\`\`\n`, read).problems;
    expect(block("packages/security/lib/index.ts")[0]).toContain(
      "must name a file under examples/",
    );
    expect(block("examples/../package.json")[0]).toContain(
      "must name a file under examples/",
    );
    expect(block("examples/docs/nothing.ts")[0]).toContain("names no file");
    expect(block(`${SERVER}#nowhere`)[0]).toContain('has no "#region nowhere"');
  });

  test("a region of a file is shown dedented", () => {
    const source =
      "function f() {\n  // #region call\n  call();\n  // #endregion\n}\n";
    const ok = checkPage(
      "p.mdx",
      '```ts from="examples/x.ts#call"\ncall();\n```\n',
      () => source,
    );
    expect(ok.problems).toEqual([]);
  });

  test("a block shown again from another page must be on that page", () => {
    const home = "site/content/index.mdx";
    const text = read(home)!;
    expect(checkPage(home, text, read).problems).toEqual([]);
    const claim = text.replace("Attempt 5: 429", "Attempt 5: 200");
    expect(checkPage(home, claim, read).problems).toEqual([
      expect.stringContaining(
        `${QUICK} has no text block titled "You should see" with this text`,
      ),
    ]);
  });
});

describe("nothing untested", () => {
  test("a JavaScript block that is not a file's text fails", () => {
    const { problems } = checkPage("p.mdx", "```js\nconst a = 1;\n```\n", read);
    expect(problems).toEqual([
      expect.stringContaining(
        "p.mdx:1: a js block is neither compiled nor a file's text",
      ),
    ]);
  });

  test("a file in a page's folder that no page shows fails", async () => {
    const folder = join(scratch, "examples");
    await Bun.write(join(folder, "docs/security/quick-start/server.ts"), "");
    await Bun.write(join(folder, "docs/security/old-page/server.ts"), "");
    await Bun.write(join(folder, "docs/tsconfig.json"), "{}");
    // Written by a command on the page, so it needs no block.
    await Bun.write(join(folder, "docs/client/quick-start/api.gen.ts"), "");
    const shown = new Set(["examples/docs/security/quick-start/server.ts"]);
    expect(await unshown(scratch, "examples/docs", shown)).toEqual([
      expect.stringContaining(
        "examples/docs/security/old-page/server.ts: no page shows it",
      ),
    ]);
  });

  test("a page folder that is a project of its own: its manifest, lock, tsconfig and generated modules need no page (control: elsewhere they do)", async () => {
    const folder = join(scratch, "projects");
    const own = "docs/client/how-to/own-project";
    for (const file of [
      "package.json",
      "bun.lock",
      "tsconfig.json",
      "src/api.gen.ts",
      "check.ts",
      "stray.ts",
      "node_modules/x/package.json",
    ])
      await Bun.write(join(folder, own, file), "{}");
    // Control: the same names in a page folder with no package.json.
    for (const file of ["bun.lock", "tsconfig.json", "notes.ts"])
      await Bun.write(join(folder, "docs/security/plain-page", file), "{}");
    const shown = new Set([`projects/${own}/check.ts`]);
    expect(await unshown(scratch, "projects/docs", shown)).toEqual([
      expect.stringContaining(
        "projects/docs/client/how-to/own-project/stray.ts: no page shows it",
      ),
      expect.stringContaining(
        "projects/docs/security/plain-page/bun.lock: no page shows it",
      ),
      expect.stringContaining(
        "projects/docs/security/plain-page/notes.ts: no page shows it",
      ),
      expect.stringContaining(
        "projects/docs/security/plain-page/tsconfig.json: no page shows it",
      ),
    ]);
  });
});

describe("types", () => {
  test("a ts block with no file is compiled, twoslash or not, and its line named", async () => {
    const content = join(scratch, "content");
    await Bun.write(
      join(content, "security/broken.mdx"),
      [
        "---",
        "title: t",
        "---",
        "",
        "```ts",
        'import { createSecurity } from "@bunnery/security";',
        "export const security: ReturnType<typeof createSecurity> = 1;",
        "```",
        "",
        '```ts title="limits.ts" twoslash',
        'const limit: number = "three";',
        "```",
      ].join("\n"),
    );
    const report = await checkSnippets({ content, examples: false });
    expect(report.compiled).toBe(2);
    expect(report.problems).toHaveLength(2);
    expect(report.problems[0]).toMatch(/broken\.mdx:7: TS2322/);
    expect(report.problems[1]).toMatch(/broken\.mdx:11: TS2322/);
  }, 120_000);
});
