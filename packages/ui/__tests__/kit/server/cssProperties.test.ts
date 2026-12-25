/**
 * The custom properties the README names as stable ("The custom
 * properties"): a host's own stylesheet sets them on a mounted UI's root or
 * a served page, so renaming one in `tokens.css` breaks those hosts without
 * a type error anywhere. This holds the README's list to the colour tokens
 * and the type and corner properties, and each of them to a declaration in
 * `tokens.css` (a colour in both dark blocks too), with negative controls.
 */
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  cssTokenName,
  UI_COLOR_TOKENS,
} from "../../../lib/kit/browser/themeColors";

const PACKAGE = join(import.meta.dir, "..", "..", "..");
const README = await Bun.file(join(PACKAGE, "README.md")).text();
const TOKENS_CSS = await Bun.file(
  join(PACKAGE, "app", "kit", "styles", "tokens.css"),
).text();

/** The colour properties: one per token, in kebab case. */
const COLOUR_PROPERTIES = UI_COLOR_TOKENS.map(
  (token) => `--${cssTokenName(token)}`,
);

/** The other stable properties: the type and the corners. */
const OTHER_PROPERTIES = [
  "--font-sans",
  "--font-mono",
  "--radius",
  "--radius-sm",
];

/** The README section's text, from its heading to the next heading of any level. */
function section(readme: string): string {
  const start = readme.indexOf("\n### The custom properties\n");
  if (start === -1) return "";
  const rest = readme.slice(start + 1);
  const end = rest.slice(4).search(/\n#{1,6} /);
  return end === -1 ? rest : rest.slice(0, end + 4);
}

/** The properties a section names in its list items (`- **…**` lines and their continuations). */
function listed(text: string): Set<string> {
  const items = text
    .split("\n- ")
    .slice(1)
    .map((item) => item.split("\n\n")[0]);
  return new Set(items.flatMap((item) => item.match(/--[a-z\d-]+/g) ?? []));
}

/** The body of the first block whose selector matches, braces balanced; `""` when there is none. */
function block(css: string, selector: RegExp): string {
  const match = selector.exec(css);
  if (match === null) return "";
  const open = css.indexOf("{", match.index);
  let depth = 0;
  for (let at = open; at < css.length; at++) {
    if (css[at] === "{") depth++;
    else if (css[at] === "}" && --depth === 0) return css.slice(open + 1, at);
  }
  return "";
}

/** Whether `body` declares `property`. */
function declares(body: string, property: string): boolean {
  return new RegExp(`(^|[\\s;{])${property}\\s*:`).test(body);
}

/** Everything wrong between the README's list and `tokens.css`. */
function surfaceProblems(readme: string, css: string): string[] {
  const problems: string[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const light = block(clean, /(^|\n):root\s*\{/);
  const forced = block(clean, /:root\[data-theme="dark"\]\s*\{/);
  const system = block(clean, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  const named = listed(section(readme));
  const expected = [...COLOUR_PROPERTIES, ...OTHER_PROPERTIES];
  for (const property of expected) {
    if (!named.has(property)) problems.push(`README: ${property} not listed`);
    if (!declares(light, property)) {
      problems.push(`tokens.css: ${property} not declared on :root`);
    }
  }
  for (const property of COLOUR_PROPERTIES) {
    if (!declares(forced, property) || !declares(system, property)) {
      problems.push(`tokens.css: ${property} not set again for dark`);
    }
  }
  for (const property of named) {
    if (!expected.includes(property)) {
      problems.push(`README: ${property} is listed but not stable`);
    }
  }
  return problems;
}

describe("the stable custom properties", () => {
  it("the README lists exactly them, and tokens.css declares each (colours in both dark blocks)", () => {
    expect(surfaceProblems(README, TOKENS_CSS)).toEqual([]);
    expect(listed(section(README)).size).toBe(
      COLOUR_PROPERTIES.length + OTHER_PROPERTIES.length,
    );
  });

  it("negative control: a property renamed in tokens.css fails", () => {
    const renamed = TOKENS_CSS.replaceAll("--accent-contrast:", "--on-accent:");
    expect(surfaceProblems(README, renamed)).toContain(
      "tokens.css: --accent-contrast not declared on :root",
    );
    const noRadius = TOKENS_CSS.replace(/--radius:/, "--corner:");
    expect(surfaceProblems(README, noRadius)).toContain(
      "tokens.css: --radius not declared on :root",
    );
  });

  it("negative control: one left out of the README, or one listed that is not stable, fails", () => {
    const missing = README.replace("`--focus`, ", "");
    expect(surfaceProblems(missing, TOKENS_CSS)).toEqual([
      "README: --focus not listed",
    ]);
    const extra = README.replace(
      "(badges, small controls).",
      "(badges, small controls), and `--space-2`.",
    );
    expect(surfaceProblems(extra, TOKENS_CSS)).toEqual([
      "README: --space-2 is listed but not stable",
    ]);
  });
});
