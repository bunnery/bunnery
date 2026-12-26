/**
 * On a phone the app header's title gives way to the live status: the title
 * wraps (two lines, then an ellipsis) and the status beside it never shrinks,
 * so a long title can not squeeze "Live" to "L…". Read from the kit's base
 * styles, since the DOM tests have no layout; the negative control is the
 * rule set the header had before, which this check refuses.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";

/** The kit's base styles. */
const BASE = readFileSync(
  join(import.meta.dir, "../../app/kit/styles/base.css"),
  "utf8",
);

/** Every `@media (max-width: 767.98px) {` block of `css`, joined. */
function phoneBlocks(css: string): string {
  const opener = "@media (max-width: 767.98px) {";
  const blocks: string[] = [];
  for (
    let start = css.indexOf(opener);
    start !== -1;
    start = css.indexOf(opener, start + opener.length)
  ) {
    let depth = 0;
    for (let index = css.indexOf("{", start); index < css.length; index += 1) {
      if (css[index] === "{") depth += 1;
      if (css[index] === "}") depth -= 1;
      if (depth === 0) {
        blocks.push(css.slice(start, index + 1));
        break;
      }
    }
  }
  expect(blocks.length, "the phone blocks").toBeGreaterThan(0);
  return blocks.join("\n");
}

/** The declarations of `selector` inside `css`, as a map. */
function rule(css: string, selector: string): Map<string, string> {
  const at = css.indexOf(`${selector} {`);
  const declarations = new Map<string, string>();
  if (at === -1) return declarations;
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  for (const line of body.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const colon = line.indexOf(":");
    if (colon !== -1) {
      declarations.set(
        line.slice(0, colon).trim(),
        line.slice(colon + 1).trim(),
      );
    }
  }
  return declarations;
}

/** What makes the phone header keep its live status whole. */
function problems(css: string): string[] {
  const phone = phoneBlocks(css);
  const found: string[] = [];
  const brand = rule(phone, ".app-header .app-brand");
  if (brand.size === 0) {
    found.push("the title has no phone rule");
  }
  if (
    brand.get("flex-shrink") === "0" ||
    brand.get("flex")?.startsWith("0 0")
  ) {
    found.push("the title does not shrink");
  }
  if (brand.get("white-space") === "nowrap") {
    found.push("the title stays on one line");
  }
  const title = rule(phone, ".app-header .app-brand-title");
  if (title.get("-webkit-line-clamp") !== "2") {
    found.push("the title does not wrap onto a second line");
  }
  const live = rule(phone, ".app-header .live-status");
  if (live.get("flex-shrink") !== "0") {
    found.push("the live status shrinks");
  }
  const badge = rule(phone, ".app-header .live-status > .badge");
  if (badge.get("text-overflow") === "ellipsis") {
    found.push("the live status ends in an ellipsis");
  }
  return found;
}

describe("the phone header", () => {
  it("wraps the title and keeps the live status whole", () => {
    expect(problems(BASE)).toEqual([]);
  });

  it("refuses the header's earlier rules (the negative control)", () => {
    const before = `@media (max-width: 767.98px) {
  .app-header .app-brand {
    display: block;
    flex-shrink: 0;
    max-width: 45%;
    overflow: hidden;
    line-height: 44px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-header .live-status > .badge {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}`;
    expect(problems(before)).toEqual([
      "the title does not shrink",
      "the title stays on one line",
      "the title does not wrap onto a second line",
      "the live status shrinks",
      "the live status ends in an ellipsis",
    ]);
  });

  it("puts the title in the clamped span in both headers", () => {
    for (const ui of ["jobs", "security"]) {
      const layout = readFileSync(
        join(import.meta.dir, `../../app/${ui}/layout/Layout.tsx`),
        "utf8",
      );
      expect(layout, ui).toContain(
        '<span className="app-brand-title">{config.title}</span>',
      );
    }
  });
});
