import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { compilerOptionsOf, importsOf, missingImports } from "../docsCheck";

/**
 * Every name a package README (or another Markdown file a package holds: a
 * guide, the provider docs) imports from a @bunnery package exists in the
 * entry it names (#1082). A README ships on npm and the documentation site's
 * reference pages quote it, so `import { docsRouter } from "@bunnery/common"`
 * there is code a reader copies and the compiler refuses: `docsRouter` is in
 * `@bunnery/common/lib/docs`. The check reads the TypeScript and JavaScript
 * blocks, and inline code spans that are a whole import statement, and asks
 * TypeScript's checker for each entry's exports (values and types), resolved
 * the way the repo resolves them (`tsconfig.base.json`, the source
 * condition), so it reads `lib/`, never a built `dts/`.
 */

const REPO = join(import.meta.dir, "../..");
const options = compilerOptionsOf(join(REPO, "tsconfig.base.json"));
const bunnery = (specifier: string): boolean =>
  specifier.startsWith("@bunnery/");

describe("package READMEs and guides import only what their entries export (#1082)", () => {
  it("reads blocks and inline imports, and reports a missing name or entry (negative control)", () => {
    const markdown = [
      "Mount it:",
      "",
      "```ts",
      'import { docsRouter } from "@bunnery/common";',
      'import { createLogger, type Logger as L } from "@bunnery/common";',
      'import { docsRouter as router } from "@bunnery/common/lib/docs";',
      'import { z } from "zod";',
      'import "@bunnery/ui/jobs/mount.css";',
      "```",
      "",
      'The builder is `s` (`import { s } from "@bunnery/jobs"`), and',
      '`import type { ChannelSocket } from "@bunnery/common/lib/channel"` names a socket.',
      "",
      "```js",
      'export { nothingHere } from "@bunnery/common/lib/no-such-module";',
      "```",
      "",
      "```bash",
      'import { notCode } from "@bunnery/common";',
      "```",
    ].join("\n");
    const imports = importsOf("README.md", markdown);
    expect(imports.map(({ line, from, names }) => [line, from, names])).toEqual(
      [
        [4, "@bunnery/common", ["docsRouter"]],
        [5, "@bunnery/common", ["createLogger", "Logger"]],
        [6, "@bunnery/common/lib/docs", ["docsRouter"]],
        [7, "zod", ["z"]],
        [8, "@bunnery/ui/jobs/mount.css", []],
        [11, "@bunnery/jobs", ["s"]],
        [12, "@bunnery/common/lib/channel", ["ChannelSocket"]],
        [15, "@bunnery/common/lib/no-such-module", ["nothingHere"]],
      ],
    );
    expect(
      missingImports(imports, { options, dir: REPO, only: bunnery }),
    ).toEqual([
      'README.md:4: "@bunnery/common" does not export docsRouter',
      'README.md:11: "@bunnery/jobs" does not export s',
      'README.md:15: "@bunnery/common/lib/no-such-module" does not resolve',
    ]);
  }, 60_000);

  it("no package's Markdown imports a name its entry does not export", async () => {
    // The READMEs, @bunnery/ui's guides, @bunnery/jobs' provider docs and the
    // bench READMEs; not the changelogs, which record what each release said.
    const files = [
      ...new Bun.Glob("packages/**/*.md").scanSync({ cwd: REPO }),
    ].filter(
      (path) =>
        !/(?:^|\/)(?:node_modules|dist|dts)\//.test(path) &&
        !path.endsWith("CHANGELOG.md"),
    );
    const imports = [];
    for (const path of files.sort()) {
      imports.push(...importsOf(path, await Bun.file(join(REPO, path)).text()));
    }
    const readmes = files.filter((path) =>
      /^packages\/[^/]+\/README\.md$/.test(path),
    );
    expect(readmes.length).toBeGreaterThanOrEqual(10);
    expect(files).toContain("packages/ui/guides/jobs.md");
    // The scan reads real imports: the packages' Markdown shows hundreds.
    expect(imports.filter((use) => bunnery(use.from)).length).toBeGreaterThan(
      200,
    );
    expect(
      missingImports(imports, { options, dir: REPO, only: bunnery }),
    ).toEqual([]);
  }, 120_000);
});
