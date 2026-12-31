/**
 * What @bunnery/create says to its users never cites the plans it was built from
 * (#1010, #1047): its thrown messages, and every
 * other string in `lib/`. "plan §4.12", "(Q-C11)", "PR-K" or
 * "storage.md §4" mean nothing to a reader of an error; a pointer to the
 * README's section does. Comments may cite them: the scan reads the code
 * with comments stripped, and covers all of `lib/`, so a new string anywhere
 * is caught. The pattern is the one the `dts/` guard uses
 * (`scripts/dtsPlanCitations.ts`), shared in `scripts/docsCheck.ts`.
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { DECLARATION_PLAN_CITATION } from "../../../scripts/docsCheck";

// A file path, not a URL's pathname: on Windows that is "/D:/…/lib/", which
// no file API opens, and anywhere it keeps a space as "%20".
const LIB = fileURLToPath(new URL("../lib/", import.meta.url));

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** The lines of `source`, comments stripped, that cite a plan. */
function planReferences(source: string): string[] {
  return transpiler
    .transformSync(source)
    .split("\n")
    .filter((line) => DECLARATION_PLAN_CITATION.test(line))
    .map((line) => line.trim());
}

describe("user-facing strings (#1010, #1047)", () => {
  test("the scan finds a reference in a string and ignores one in a comment (negative control)", () => {
    const source = [
      "// a comment may cite plan §4.12 and storage.md §4",
      "/** so may JSDoc (PR-K, Q-C11) */",
      'export function f(): never { throw new Error("refused (plan §4.12)"); }',
      "export const g = (): string => `see layers.md L9 (PR-AN)`;",
      'export const h = (): string => "as decided (Q-C11)";',
      'export const ok = (): string => "see the README\'s Errors section (RFC 9111 §5.2)";',
    ].join("\n");
    expect(planReferences(source)).toHaveLength(3);
  });

  test("no module in lib/ ships a plan reference", async () => {
    const found: string[] = [];
    let files = 0;
    for await (const file of new Glob("**/*.ts").scan(LIB)) {
      files++;
      const source = await Bun.file(join(LIB, file)).text();
      for (const line of planReferences(source)) {
        found.push(`${file}: ${line}`);
      }
    }
    expect(files).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });
});
