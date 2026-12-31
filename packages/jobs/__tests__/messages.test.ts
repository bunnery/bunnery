/**
 * What @bunnery/jobs says to its users never cites the plans it was built from
 * (#1010, #1047): its thrown and logged messages, its management API's OpenAPI and AsyncAPI documents, and every
 * other string in `lib/`. "plan §4.12", "(Q-C11)", "PR-K" or
 * "storage.md §4" mean nothing to a reader of an error; a pointer to the
 * README's section does. Comments may cite them: the scan reads the code
 * with comments stripped, and covers all of `lib/`, so a new string anywhere
 * is caught. The pattern is the one the `dts/` guard uses
 * (`scripts/dtsPlanCitations.ts`), shared in `scripts/docsCheck.ts`.
 */
import { readdirSync } from "node:fs";
import { describe, expect, test, afterAll } from "bun:test";
import { Glob } from "bun";
import {
  DECLARATION_PLAN_CITATION,
  PLAN_CITATION,
} from "../../../scripts/docsCheck";
import { createJobsApi } from "../lib/api/createJobsApi";
import { REMOTE_PROBLEM_CODES } from "../lib/remote/constants";
import { apiConfig, openContexts } from "./api/fixtures";

const LIB = new URL("../lib/", import.meta.url).pathname;

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** The lines of `source`, comments stripped, that cite a plan. */
function planReferences(source: string): string[] {
  return transpiler
    .transformSync(source)
    .split("\n")
    .filter((line) => DECLARATION_PLAN_CITATION.test(line))
    .map((line) => line.trim());
}

afterAll(async () => {
  await Promise.all(openContexts.map((jobs) => jobs.close()));
});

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
      const source = await Bun.file(LIB + file).text();
      for (const line of planReferences(source)) {
        found.push(`${file}: ${line}`);
      }
    }
    expect(files).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });

  test("the management API's OpenAPI and AsyncAPI documents cite none", () => {
    const api = createJobsApi(apiConfig());
    const openapi = JSON.stringify(api.openapi());
    const asyncapi = JSON.stringify(api.asyncapi());
    expect(openapi.length).toBeGreaterThan(1000);
    expect(asyncapi.length).toBeGreaterThan(1000);
    expect(openapi).not.toMatch(DECLARATION_PLAN_CITATION);
    expect(asyncapi).not.toMatch(DECLARATION_PLAN_CITATION);
  });
});

describe("the remote workers' published documents", () => {
  const DOCS = new URL("../docs/remote/", import.meta.url).pathname;
  /** The pattern without its global flag, so `test()` keeps no state. */
  const citation = new RegExp(
    PLAN_CITATION.source,
    PLAN_CITATION.flags.replace("g", ""),
  );

  test("every guide, the protocol and its OpenAPI document cite no plan", async () => {
    const found: string[] = [];
    const names = (readdirSync(DOCS, { recursive: true }) as string[])
      .filter((name) => name.endsWith(".md") || name.endsWith(".json"))
      .sort();
    expect(names).toContain("PROTOCOL.md");
    expect(names).toContain("transports/http-stream.md");
    expect(names.length).toBeGreaterThanOrEqual(9);
    for (const name of names) {
      const text = await Bun.file(`${DOCS}${name}`).text();
      expect(text.length, name).toBeGreaterThan(1000);
      for (const line of text.split("\n")) {
        if (citation.test(line)) {
          found.push(`${name}: ${line.trim()}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  test("the control: the same scan finds a planted citation", () => {
    expect(citation.test("as plan §7.2 says")).toBe(true);
    expect(citation.test("see remote-transports.md §4.3.1")).toBe(true);
  });
});

describe("the remote protocol's problem codes", () => {
  const PROTOCOL = new URL("../docs/remote/PROTOCOL.md", import.meta.url)
    .pathname;

  /** The codes the rows of the problem table in `text` name, in its first column. */
  function tableCodes(text: string): Set<string> {
    const start = text.indexOf("## 9. Problems");
    const end = text.indexOf("\n## ", start + 1);
    const codes = new Set<string>();
    for (const line of text.slice(start, end).split("\n")) {
      const first = /^\| ([^|]+) \|/.exec(line)?.[1] ?? "";
      for (const code of first.matchAll(/`([A-Z_]+)`/g)) {
        codes.add(code[1]!);
      }
    }
    return codes;
  }

  test("every code the package sends has a row in PROTOCOL.md's table, ISOLATION_REQUIRED at 403 among them", async () => {
    const text = await Bun.file(PROTOCOL).text();
    const listed = tableCodes(text);
    expect(REMOTE_PROBLEM_CODES.filter((code) => !listed.has(code))).toEqual(
      [],
    );
    expect(text).toContain("| `ISOLATION_REQUIRED` | 403 |");
    expect(text).toContain(
      "| `4403` | `EXECUTOR_UNKNOWN`, `ISOLATION_REQUIRED` |",
    );
  });

  test("the control: a table without the ISOLATION_REQUIRED row is found short", async () => {
    const text = (await Bun.file(PROTOCOL).text())
      .split("\n")
      .filter((line) => !line.startsWith("| `ISOLATION_REQUIRED` |"))
      .join("\n");
    expect(
      REMOTE_PROBLEM_CODES.filter((code) => !tableCodes(text).has(code)),
    ).toEqual(["ISOLATION_REQUIRED"]);
  });
});
