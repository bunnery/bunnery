/**
 * What the package says to its users (its thrown and logged messages, and
 * every other string it ships) never cites the plan it was built from:
 * "plan §3.6", "R21" or a PR name means nothing to a reader of an error.
 * Comments may cite them; the scan reads the code with comments stripped.
 */
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

const LIB = new URL("../lib/", import.meta.url).pathname;

/** A section sign, a parenthesised requirement number such as "(R21)" or "(plan §5.3, R7)", or a PR name such as "PR-AN". */
const PLAN_REFERENCE = /§|\(R\d+\b|\bR\d+\)|\bPR-[A-Z0-9]+\b/;

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** The lines of `source`, comments stripped, that cite the plan. */
function planReferences(source: string): string[] {
  return transpiler
    .transformSync(source)
    .split("\n")
    .filter((line) => PLAN_REFERENCE.test(line))
    .map((line) => line.trim());
}

describe("user-facing strings", () => {
  test("the scan finds a reference in a string and ignores one in a comment (negative control)", () => {
    const source = [
      "// a comment may cite plan §3.6 and R21",
      "/** so may JSDoc (PR-AN) */",
      'export function f(): never { throw new Error("needs softPurge (plan §3.6, R21)"); }',
      "export const g = (): string => `refused (PR-AN)`;",
      'export const h = (): string => "fails over (R7)";',
      'export const ok = (): string => "an R2 bucket";',
    ].join("\n");
    expect(planReferences(source)).toHaveLength(3);
  });

  test("no module in lib/ ships a plan reference", async () => {
    const found: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(LIB)) {
      const source = await Bun.file(LIB + file).text();
      for (const line of planReferences(source)) {
        found.push(`${file}: ${line}`);
      }
    }
    expect(found).toEqual([]);
  });
});
