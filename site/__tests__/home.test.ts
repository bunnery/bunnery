/** The home page: every package on it, its types as TypeScript gives them, and the speed section that waits for real numbers. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Files } from "../src/build";
import { buildSite, closeSearch } from "../src/build";
import { shortTip } from "../src/code";
import type { Build, Page } from "../src/layout";
import { Home } from "../src/layout";
import type { PerformanceResults } from "../src/performance";
import { PERFORMANCE, PERFORMANCE_AFTER } from "../src/performance";
import { AREAS, sections } from "../src/sections";

let home: string;
beforeAll(async () => {
  const built: Files = await buildSite();
  home = built.get("index.html") as string;
}, 60_000);
afterAll(() => closeSearch());

/** What a tip says, as a reader sees it, from the built page. */
const tips = (html: string) =>
  [...html.matchAll(/role="tooltip" id="[^"]+">([^<]*)</g)].map(([, text]) =>
    text
      .replaceAll("&#x3C;", "<")
      .replaceAll("&#x26;", "&")
      .replaceAll("&quot;", '"')
      .replace(/\s+/g, " "),
  );

describe("the home page", () => {
  test("lists every package, under each area, with what it gives", () => {
    for (const area of AREAS) expect(home).toContain(`>${area.title}</h3>`);
    // As React writes text into HTML.
    const html = (text: string) => text.replaceAll("'", "&#x27;");
    const missing = sections
      .flatMap((section) => [section.job, ...section.gives])
      .filter((text) => !home.includes(html(text)));
    expect(missing).toEqual([]);
    for (const section of sections)
      expect(AREAS.map(({ id }) => id)).toContain(section.area);
  });

  test("its code's types are the ones TypeScript gives", () => {
    const shown = tips(home.slice(0, home.indexOf('class="jobs"')));
    expect(shown).toContain("params: { list: string; }");
    expect(shown).toContain("body: { title: string; due: Date; }");
    // The hover never names the helper types that work them out.
    expect(shown.join("\n")).not.toContain("Prettify");
  });

  test("makes no claim about speed until there are numbers", () => {
    expect(PERFORMANCE).toBeUndefined();
    expect(home).not.toContain('class="speed"');
    expect(home).not.toMatch(/faster|requests per second/i);
    // The heading the section will follow is there for when they come.
    expect(home).toContain(`id="${PERFORMANCE_AFTER}"`);
  });
});

describe("the speed section", () => {
  const results: PerformanceResults = {
    heading: "How fast it answers",
    intro: "Three frameworks, one machine.",
    unit: "requests per second",
    higherIsBetter: true,
    measured: "2026-12-01",
    method: "On one machine.",
    scenarios: [
      {
        name: "Plain text",
        results: [
          { name: "A", value: 200, ours: true },
          { name: "B", value: 100 },
        ],
      },
    ],
  };
  const build: Build = {
    pages: new Map(),
    assets: { css: "", js: "", search: "" },
    production: false,
    version: () => "1.0",
  };
  const page = (html: string): Page => ({
    url: "/",
    title: "Home",
    heading: "Home",
    navTitle: "Home",
    description: "",
    modified: "2026-12-01",
    html,
    headings: [],
  });
  const part = (id: string) => `<h2 id="${id}">Part</h2><p>Words.</p>`;

  test("follows its heading, with each bar as long as its share", () => {
    const html = renderToStaticMarkup(
      Home({
        page: page(`<p>Lede.</p>${part(PERFORMANCE_AFTER)}${part("last")}`),
        build,
        speed: results,
      }),
    );
    const at = (text: string) => html.indexOf(text);
    expect(at('class="speed"')).toBeGreaterThan(
      at(`id="${PERFORMANCE_AFTER}"`),
    );
    expect(at('class="speed"')).toBeLessThan(at('id="last"'));
    expect(html).toContain("inline-size:100.0%");
    expect(html).toContain("inline-size:50.0%");
    expect(html).toContain('<div class="ours"><dt>A</dt>');

    // Fewer is better: the smaller figure gets the full bar.
    const fewer = renderToStaticMarkup(
      Home({
        page: page(part(PERFORMANCE_AFTER)),
        build,
        speed: { ...results, higherIsBetter: false },
      }),
    );
    expect(fewer).toMatch(
      /<dt>B<\/dt><dd><span class="track"><span class="bar" style="inline-size:100.0%"/,
    );
  });

  test("cannot vanish: without its heading the build fails", () => {
    expect(() =>
      Home({ page: page(part("other")), build, speed: results }),
    ).toThrow(`no "${PERFORMANCE_AFTER}" heading`);
  });
});

describe("a type's tip", () => {
  test("leaves out a member's owner when that owner has type arguments", () => {
    expect(
      shortTip(
        "(property) BunRequest<{ id: string; }, ResolveValid<...>>.params: { id: string; }",
      ),
    ).toBe("params: { id: string; }");
    expect(shortTip("(property) LimitRule.limit: number")).toBe(
      "LimitRule.limit: number",
    );
    expect(shortTip("const app: BunHttpAdapter<unknown, never>")).toBe(
      "const app: BunHttpAdapter<unknown, never>",
    );
    expect(shortTip("(a: Map<string, () => void>) => x.y")).toBe(
      "(a: Map<string, () => void>) => x.y",
    );
  });
});
