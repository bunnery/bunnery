/**
 * What the UIs show and say never cites the plans they were built from
 * (#1010): a hint such as "(topologies.md)" or "(layers.md L9)" means
 * nothing to an operator. Covers the servers (`lib/`) and the browser apps
 * (`app/`, the generated route maps included, which carry the APIs'
 * descriptions). Comments may cite plans: the scan reads the code with
 * comments stripped.
 */
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

const ROOT = new URL("../", import.meta.url).pathname;

/** A section sign, a requirement number such as "(R21)", a PR name such as "PR-AN", or a Markdown file's name such as "layers.md". */
const PLAN_REFERENCE = /§|\(R\d+\b|\bR\d+\)|\bPR-[A-Z0-9]+\b|\b[\w-]+\.md\b/;

const ts = new Bun.Transpiler({ loader: "ts" });
const tsx = new Bun.Transpiler({ loader: "tsx" });

/** The lines of `source`, comments stripped, that cite a plan. */
function planReferences(source: string, jsx: boolean): string[] {
  return (jsx ? tsx : ts)
    .transformSync(source)
    .split("\n")
    .filter((line) => PLAN_REFERENCE.test(line))
    .map((line) => line.trim());
}

describe("user-facing strings (#1010)", () => {
  test("the scan finds a reference in a string or a JSX attribute and ignores one in a comment (negative control)", () => {
    const source = [
      "// a comment may cite topologies.md and ui.md §4.3",
      "/** so may JSDoc (PR-AN) */",
      'export const hint = "several hosts with agents (topologies.md).";',
      'export const field = () => <input title="a rate limit (layers.md L9)" />;',
      'export const ok = "see the bun-security README\'s Rate limits section";',
    ].join("\n");
    expect(planReferences(source, true)).toHaveLength(2);
  });

  test("no module in lib/ or app/ ships a plan reference", async () => {
    const found: string[] = [];
    for (const dir of ["lib", "app"]) {
      for await (const file of new Glob("**/*.{ts,tsx}").scan(ROOT + dir)) {
        const source = await Bun.file(`${ROOT}${dir}/${file}`).text();
        for (const line of planReferences(source, file.endsWith(".tsx"))) {
          found.push(`${dir}/${file}: ${line}`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});
