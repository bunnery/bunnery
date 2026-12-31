/** The home page: every package on it, its types as TypeScript gives them, and the speed section with its losses. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Files } from "../src/build";
import { buildSite, closeSearch } from "../src/build";
import { shortTip } from "../src/code";
import type { Build, Page } from "../src/layout";
import { Home, withCode } from "../src/layout";
import type { PerformanceResults } from "../src/performance";
import { PERFORMANCE, PERFORMANCE_AFTER } from "../src/performance";
import { AREAS, sections } from "../src/sections";

let home: string;
// Building the site takes about 20 s with four test files building it at
// once on a quiet 16-core machine (measured), and more than 60 s at a load
// of 58, where the old 60 s cap failed. 180 s leaves room for a busy one.
beforeAll(async () => {
  const built: Files = await buildSite();
  home = built.get("index.html") as string;
}, 180_000);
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

  test("shows the speed figures after their heading, with where bunnery is slower", () => {
    if (PERFORMANCE === undefined) throw new Error("no speed figures");
    const at = (text: string) => home.indexOf(text);
    expect(at('class="speed"')).toBeGreaterThan(
      at(`id="${PERFORMANCE_AFTER}"`),
    );
    // Every chart is drawn, the machine and Bun's build are named, and each
    // loss is listed: a figure where bunnery is behind is never left out.
    for (const group of PERFORMANCE.groups) {
      expect(home).toContain(`<h3>${group.heading}</h3>`);
      for (const scenario of group.scenarios)
        expect(home).toContain(`<figcaption>${scenario.name}, in `);
    }
    const losses = PERFORMANCE.groups
      .flatMap(({ scenarios }) => scenarios)
      .filter(({ results, higherIsBetter }) => {
        const ours = results.find((one) => one.ours)?.value ?? 0;
        return results.some((one) =>
          higherIsBetter ? one.value > ours : one.value < ours,
        );
      });
    expect(losses.length).toBeGreaterThan(0);
    expect(PERFORMANCE.limits.length).toBeGreaterThan(0);
    for (const limit of PERFORMANCE.limits)
      expect(home).toContain(
        renderToStaticMarkup(createElement(Fragment, null, ...withCode(limit))),
      );
    expect(home).toContain("Bun 1.4.6-canary.1+b05d24ecf");
  });
});

describe("the speed section", () => {
  const results: PerformanceResults = {
    heading: "How fast it answers",
    intro: "Three frameworks, one machine.",
    measured: "2026-12-01",
    method: "On one machine.",
    limits: ["Slower at one thing."],
    groups: [
      {
        heading: "On one runtime",
        intro: "Two frameworks.",
        scenarios: [
          {
            name: "Plain text",
            unit: "requests per second",
            higherIsBetter: true,
            results: [
              { name: "A", value: 200, ours: true },
              { name: "B", value: 100 },
            ],
          },
        ],
      },
    ],
  };
  const build: Build = {
    pages: new Map(),
    assets: { css: "", js: "", search: "" },
    production: false,
    version: () => "1.0",
    bun: "1.4.2",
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
        speed: {
          ...results,
          groups: results.groups.map((group) => ({
            ...group,
            scenarios: group.scenarios.map((scenario) => ({
              ...scenario,
              higherIsBetter: false,
            })),
          })),
        },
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
