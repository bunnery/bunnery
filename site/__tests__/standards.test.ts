/** The rules every page is held to beyond being well formed, each with the page it must refuse. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { KNOWN } from "../src/known";
import { sections, SITE } from "../src/sections";
import type { PageRecord } from "../src/standards";
import {
  importsOf,
  isGuide,
  isPadded,
  searchWords,
  standardsProblems,
  WITH_OTHERS,
} from "../src/standards";

const DESCRIPTION =
  "Count each visitor's requests to one route of a Bun server, answer 429 once there are too many, and let them in again once the minute has passed.";

/** A page that passes every rule; each test changes one thing. */
const page = (over: Partial<PageRecord> = {}): PageRecord => ({
  url: "/security/how-to/limit-a-route/",
  title: "Limit requests to one route in Bun",
  description: DESCRIPTION,
  navTitle: "Limit a route",
  copy: [
    "# Limit requests to one route in Bun",
    "",
    "```ts",
    'import { createSecurity } from "@bunnery/security";',
    "```",
    "",
    "## Next",
    "",
    `[Ban an address](${SITE.url}/security/bans/) after it is refused.`,
    "",
  ].join("\n"),
  ...over,
});

/** The problems of these pages, the one above first. */
const problems = (...more: Partial<PageRecord>[]) =>
  standardsProblems([page(), ...more.map((over) => page(over))]);

/** A section given a "With other packages" page for a test. */
const withOthers = sections.find(({ slug }) => slug === "nest")!;
const borrowed = "how-to/limit-with-security";

// The real lists name real pages, which these made-up ones are not: each
// test starts with every list empty, and the menu as it was.
let saved: [string[], string[]][] = [];
let menu = withOthers.menu;
beforeEach(() => {
  saved = Object.values(KNOWN).map((list) => [list, list.splice(0)]);
  menu = withOthers.menu;
  withOthers.menu = menu.map((group) => ({
    ...group,
    pages: [...group.pages],
  }));
});
afterEach(() => {
  for (const [list, entries] of saved) list.splice(0, list.length, ...entries);
  withOthers.menu = menu;
});

describe("the page rules", () => {
  test("a page that keeps every rule passes", () => {
    expect(problems()).toEqual([]);
  });

  test("a description under 140 letters, and under 120 even on the list", () => {
    const short = DESCRIPTION.slice(0, 130);
    expect(
      standardsProblems([page({ description: short })]).join("\n"),
    ).toContain("its description has 130 letters; write 140 to 160");
    KNOWN.shortDescriptions.push("/security/how-to/limit-a-route/");
    expect(standardsProblems([page({ description: short })])).toEqual([]);
    expect(
      standardsProblems([page({ description: DESCRIPTION.slice(0, 100) })]),
    ).toEqual([
      "/security/how-to/limit-a-route/: its description has 100 letters; no page may have under 120",
    ]);
  });

  test("a title under 25 letters", () => {
    expect(standardsProblems([page({ title: "Bans" })])).toEqual([
      "/security/how-to/limit-a-route/: its title has 4 letters; a search needs at least 25",
    ]);
  });

  test("a description that is its title with a few words added", () => {
    expect(
      isPadded("Rate limit an API in Bun", "Rate limit an API in Bun."),
    ).toBe(true);
    expect(
      isPadded(
        "Rate limit an API in Bun",
        "Rate limit an API in Bun with throttle.",
      ),
    ).toBe(true);
    // The title's words in a description that says more pass.
    expect(isPadded("Rate limit an API in Bun", DESCRIPTION)).toBe(false);
    expect(
      standardsProblems([
        page({
          title: "Limit requests to one route of a Bun server",
          description: "Limit requests to one route of a Bun server, today.",
        }),
      ]).join("\n"),
    ).toContain("its description is its title with a few words added");
  });

  test("two menu entries with one name in a section, but a guide's reference page may share it", () => {
    const twice = problems({
      url: "/security/how-to/limit-another/",
      title: "Limit another route of a Bun server",
    });
    expect(twice).toEqual([
      `/security/how-to/limit-another/: its menu name "Limit a route" is also /security/how-to/limit-a-route/'s. Give one another navTitle`,
    ]);
    // In another section, or on the Reference shelf, it is another entry.
    expect(
      problems({
        url: "/common/how-to/limit-a-route/",
        title: "Throttle one route of a Bun server",
        copy: page().copy!.replace("@bunnery/security", "@bunnery/common"),
      }),
    ).toEqual([]);
    expect(
      problems({
        url: "/security/reference/limit-a-route/",
        title: "Route limit options for Bun servers",
      }),
    ).toEqual([]);
  });

  test("two titles with the same search words compete, unless each names a different package", () => {
    expect(searchWords("Rate limit an API with @bunnery/security")).toBe(
      "api limit rate",
    );
    expect(searchWords("Rate limit a Bun API")).toBe("api limit rate");
    const rival = {
      url: "/common/how-to/limit-one-route/",
      title: "Limit requests to one route with @bunnery/common",
      navTitle: "Another name",
      copy: page().copy!.replace("@bunnery/security", "@bunnery/common"),
    };
    expect(problems(rival)).toEqual([
      "/common/how-to/limit-one-route/: its title has the same search words as /security/how-to/limit-a-route/'s (limit one requests route to). Give one another angle",
    ]);
    // "Fix @bunnery/sql errors" and "Fix @bunnery/client errors" are two searches.
    expect(
      standardsProblems([
        page({ title: "Fix @bunnery/security errors on Bun servers" }),
        page({
          ...rival,
          title: "Fix @bunnery/common errors on Bun servers",
        }),
      ]),
    ).toEqual([]);
    KNOWN.sameSearch.push(
      "/common/how-to/limit-one-route/ /security/how-to/limit-a-route/",
    );
    expect(problems(rival)).toEqual([]);
  });

  test("a guide with no ## Next, or a Next with no link; other pages need none", () => {
    const without = page().copy!.replace(/## Next[\s\S]*/, "");
    expect(standardsProblems([page({ copy: without })])).toEqual([
      "/security/how-to/limit-a-route/: it is a guide with no ## Next and a link under it",
    ]);
    const unlinked = page().copy!.replace(/\[([^\]]+)\]\([^)]+\)/, "$1");
    expect(standardsProblems([page({ copy: unlinked })]).join("\n")).toContain(
      "no ## Next and a link under it",
    );
    // A link in a code block under Next is code, not a way on.
    const coded = page().copy!.replace(
      /\[Ban[^\n]*/,
      "```ts\n// [a](/security/bans/)\n```",
    );
    expect(standardsProblems([page({ copy: coded })]).join("\n")).toContain(
      "no ## Next and a link under it",
    );
    for (const url of [
      "/security/",
      "/security/mistakes/",
      "/security/reference/limits/",
      "/security/ai-agents/",
      "/start/",
    ])
      expect(isGuide(url)).toBe(false);
    expect(isGuide("/security/course/bans/")).toBe(true);
  });

  test("a page in With other packages links to every package its code imports", () => {
    withOthers.menu.push({ title: WITH_OTHERS, pages: [borrowed] });
    const url = `/nest/${borrowed}/`;
    const code = [
      "```ts",
      'import { BunHttpAdapter } from "@bunnery/nest";',
      'import { SecurityModule } from "@bunnery/nest/security";',
      'import { createSecurity } from "@bunnery/security";',
      'const store = await import("@bunnery/cache");',
      "```",
    ].join("\n");
    const copy = `# A page\n\n${code}\n\n## Next\n\n[Nest jobs](${SITE.url}/nest/jobs/)\n`;
    expect(importsOf(copy)).toEqual(
      new Set(["@bunnery/nest", "@bunnery/security", "@bunnery/cache"]),
    );
    expect(standardsProblems([page({ url, navTitle: "One", copy })])).toEqual([
      `${url}: its code imports @bunnery/security, @bunnery/cache, and its text links to no page of them`,
    ]);
    const linked = `${copy}\nSee [rate limits](/security/rate-limits/) and [the cache](${SITE.url}/cache/).\n`;
    expect(
      standardsProblems([page({ url, navTitle: "One", copy: linked })]),
    ).toEqual([]);
  });

  test("a guide whose code imports other packages and not its section's", () => {
    const copy = page().copy!.replace("@bunnery/security", "@bunnery/common");
    expect(standardsProblems([page({ copy })])).toEqual([
      `/security/how-to/limit-a-route/: its code imports @bunnery/common and not @bunnery/security: move it to the section of its package, or to "${WITH_OTHERS}"`,
    ]);
    // Code that imports no package of ours at all is not about placement.
    const bare = page().copy!.replace(/import[^\n]*/, "const a = 1;");
    expect(standardsProblems([page({ copy: bare })])).toEqual([]);
    // In With other packages it may: there the page links each package instead.
    withOthers.menu.push({ title: WITH_OTHERS, pages: [borrowed] });
    expect(
      standardsProblems([
        page({
          url: `/nest/${borrowed}/`,
          copy: `${copy}\n[common](/common/)\n`,
        }),
      ]),
    ).toEqual([]);
  });

  test("the lists only shrink: a listed page that passes, or is gone, is a problem", () => {
    KNOWN.shortTitles.push("/security/how-to/limit-a-route/", "/gone/");
    expect(problems()).toEqual([
      "/security/how-to/limit-a-route/: it passes now. Delete its line from KNOWN.shortTitles in src/known.ts",
      "/gone/: it is not a page. Delete its line from KNOWN.shortTitles in src/known.ts",
    ]);
    KNOWN.shortTitles.length = 0;
    KNOWN.sameSearch.push("/a/ /b/");
    expect(problems()).toEqual([
      "/a/ /b/: these titles no longer share their search words. Delete the line from KNOWN.sameSearch in src/known.ts",
    ]);
  });
});
