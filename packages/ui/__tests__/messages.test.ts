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

/** A section sign, a requirement number such as "(R21)", a PR name such as "PR-AN", a Markdown file's name such as "layers.md", or a bare layer number such as "(L9)" or "(L3.2)". */
const PLAN_REFERENCE =
  /§|\(R\d+\b|\bR\d+\)|\bPR-[A-Z0-9]+\b|\b[\w-]+\.md\b|\(L\d+(?:\.\d+)*\)/;

const ts = new Bun.Transpiler({ loader: "ts" });
const tsx = new Bun.Transpiler({ loader: "tsx" });

/** Whether `source` can hold a plan reference once transpiled: its text matches, or it has an escape (`\u`, `\x`) that may print as one. */
function couldCite(source: string): boolean {
  return (
    PLAN_REFERENCE.test(source) ||
    source.includes("\\u") ||
    source.includes("\\x")
  );
}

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
      'export const section = { label: "Rate limits (L9)" };',
      'export const nested = { label: "Crawlers (L3.2)" };',
    ].join("\n");
    expect(planReferences(source, true)).toHaveLength(4);
    expect(couldCite(source)).toBe(true);
  });

  test("a file passed over unread cannot cite a plan: one written in escapes is still read (negative control)", () => {
    // `§` and `\x50` print as "§" and "P" once transpiled.
    const escaped = 'export const hint = "see \\u00a7 3 and \\x50R-C1";';
    expect(PLAN_REFERENCE.test(escaped)).toBe(false);
    expect(planReferences(escaped, false)).toHaveLength(1);
    expect(couldCite(escaped)).toBe(true);
    expect(couldCite('export const ok = "a plain message";')).toBe(false);
  });

  test("no module in lib/ or app/ ships a plan reference", async () => {
    const found: string[] = [];
    for (const dir of ["lib", "app"]) {
      for await (const file of new Glob("**/*.{ts,tsx}").scan(ROOT + dir)) {
        const source = await Bun.file(`${ROOT}${dir}/${file}`).text();
        // Only a file that could cite a plan is transpiled: one whose text
        // matches, or that writes an escape the transpiler may print as the
        // character itself. That is about 150 of 540 files, a third of the
        // work (0.1 s quiet in all, but over 5 s in a loaded serial run).
        if (!couldCite(source)) continue;
        for (const line of planReferences(source, file.endsWith(".tsx"))) {
          found.push(`${dir}/${file}: ${line}`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});
