/**
 * On a phone the app header's title and live status share a row while both
 * fit whole: the title takes the room the status leaves, down to its longest
 * word, and wraps (two lines, then an ellipsis); when they do not fit, the
 * header wraps and the status takes a row of its own, where a status longer
 * than the screen wraps too. So a long title can not squeeze "Live" to "L…",
 * and a long status ("Polling 5s · events: local · publishing: no") can not
 * run past the screen's edge. Read from the kit's base styles, since the DOM
 * tests have no layout (`jobs/e2e/phoneHeader.e2e.test.ts` measures it in
 * Chrome); the negative controls are the two rule sets the header had
 * before, which this check refuses.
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

/** What makes the phone header keep its title and live status whole and on screen. */
function problems(css: string): string[] {
  const phone = phoneBlocks(css);
  const found: string[] = [];
  const header = rule(phone, ".app-header");
  if (header.get("flex-wrap") !== "wrap") {
    found.push("the status can not move to a row of its own");
  }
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
  if (brand.has("min-width") || brand.get("max-width") !== "100%") {
    found.push("the title's least width is not its longest word");
  }
  const title = rule(phone, ".app-header .app-brand-title");
  if (title.get("-webkit-line-clamp") !== "2") {
    found.push("the title does not wrap onto a second line");
  }
  if (title.get("overflow-wrap") === "anywhere") {
    found.push("the title breaks inside a word");
  }
  const badge = rule(phone, ".app-header .live-status > .badge");
  if (badge.get("text-overflow") === "ellipsis") {
    found.push("the live status ends in an ellipsis");
  }
  if (badge.get("white-space") !== "normal") {
    found.push("the live status never wraps");
  }
  return found;
}

describe("the phone header", () => {
  it("wraps the title, and moves or wraps the live status rather than cut it", () => {
    expect(problems(BASE)).toEqual([]);
  });

  it("refuses the header's first rules (a negative control)", () => {
    const before = `@media (max-width: 767.98px) {
  .app-header {
    flex-wrap: nowrap;
  }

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
      "the status can not move to a row of its own",
      "the title does not shrink",
      "the title stays on one line",
      "the title's least width is not its longest word",
      "the title does not wrap onto a second line",
      "the live status ends in an ellipsis",
      "the live status never wraps",
    ]);
  });

  it("refuses the rules that kept the status from shrinking (a negative control)", () => {
    // A long status ran past the screen's edge with these: to x=444 at 375px.
    const unshrinking = `@media (max-width: 767.98px) {
  .app-header {
    flex-wrap: nowrap;
  }

  .app-header .app-brand {
    flex: 0 1 auto;
    min-width: 6ch;
  }

  .app-header .app-brand-title {
    display: -webkit-box;
    overflow: hidden;
    overflow-wrap: anywhere;
    -webkit-line-clamp: 2;
  }

  .app-header .live-status {
    flex-shrink: 0;
    overflow: visible;
  }

  .app-header .live-status > .badge {
    white-space: nowrap;
  }
}`;
    expect(problems(unshrinking)).toEqual([
      "the status can not move to a row of its own",
      "the title's least width is not its longest word",
      "the title breaks inside a word",
      "the live status never wraps",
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
