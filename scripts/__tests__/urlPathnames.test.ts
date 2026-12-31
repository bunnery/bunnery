import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { describe, expect, it } from "bun:test";

/**
 * Shipped code never turns a module's URL into a file path with `.pathname`.
 * A pathname keeps a space as `%20` ("/home/me/my%20app/…") and is
 * "/C:/…" on Windows, so a file opened or spawned from it is not found:
 * @bunnery/security's and @bunnery/cache's conformance kits could not start
 * their cross-process worker from a project in a folder named with a space
 * (#1492).
 * `fileURLToPath(new URL(…, import.meta.url))` is the file path, and
 * `import.meta.dir` the module's folder.
 */

const REPO = join(import.meta.dir, "../..");

/** A module URL read as a file path through its pathname. */
const URL_PATHNAME = /import\.meta\.url\s*\)\s*\.pathname\b/;

/** The `path: line` of each line in `source` that reads a URL's pathname as a file path. */
function pathnameReads(path: string, source: string): string[] {
  const lines = source.split("\n");
  return lines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => {
      // A call wrapped over lines puts `.pathname` on the next one.
      const next = lines[index + 1] ?? "";
      return (
        URL_PATHNAME.test(line) ||
        (/import\.meta\.url\s*\)\s*$/.test(line) &&
          /^\s*\.pathname\b/.test(next))
      );
    })
    .map(({ line, index }) => `${path}:${index + 1}: ${line.trim()}`);
}

describe("shipped code reads no module URL's pathname as a file path", () => {
  it("the scan finds one on a line and one wrapped over two, and passes fileURLToPath (negative control)", () => {
    expect(
      pathnameReads(
        "x.ts",
        [
          'const a = new URL("./w.ts", import.meta.url).pathname;',
          'const b = new URL("./w.ts", import.meta.url)',
          "  .pathname;",
          'const c = fileURLToPath(new URL("./w.ts", import.meta.url));',
          "const d = new URL(request.url).pathname;",
        ].join("\n"),
      ),
    ).toEqual([
      'x.ts:1: const a = new URL("./w.ts", import.meta.url).pathname;',
      'x.ts:2: const b = new URL("./w.ts", import.meta.url)',
    ]);
  });

  it("in any package's lib/", () => {
    const found: string[] = [];
    for (const path of new Glob("packages/*/lib/**/*.{ts,tsx}").scanSync({
      cwd: REPO,
    })) {
      found.push(
        ...pathnameReads(path, readFileSync(join(REPO, path), "utf8")),
      );
    }
    expect(found).toEqual([]);
  });
});
