/** The site's one menu, as every built page writes it: every page in it, nested, with the reader's place marked. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Files } from "../src/build";
import { buildSite, closeSearch } from "../src/build";
import type { MenuItem } from "../src/layout";
import { Branch, MENU, SEARCH } from "../src/layout";
import { AREAS, SITE, sections } from "../src/sections";

let built: Files;
/** Every page's address and its HTML, moved pages left out. */
let pages: [url: string, html: string][];
beforeAll(async () => {
  built = await buildSite();
  pages = [...built]
    .filter(
      ([name, body]) =>
        name.endsWith("index.html") &&
        typeof body === "string" &&
        !body.includes('http-equiv="refresh"'),
    )
    .map(([name, body]) => [
      `/${name.replace(/index\.html$/, "")}`,
      body as string,
    ]);
}, 60_000);
afterAll(() => closeSearch());

/** The menu's own HTML. */
const menuOf = (html: string) => {
  const start = html.indexOf(`<nav id="${MENU}"`);
  return start < 0 ? "" : html.slice(start, html.indexOf("</nav>", start));
};

/** How the menu of one page is built: its links, where the page is marked, and which branches are open. */
function read(menu: string) {
  const links: string[] = [];
  const current: { href: string; depth: number }[] = [];
  /** Each open `details` around the tag being read: whether it holds the current page. */
  const stack: { open: boolean; holds: boolean }[] = [];
  let deepest = 0;
  let strayOpen = 0;
  for (const [, close, tag, attributes] of menu.matchAll(
    /<(\/?)(details|a)\b([^>]*)>/g,
  )) {
    if (tag === "details") {
      if (close) {
        const left = stack.pop()!;
        if (left.open && !left.holds) strayOpen++;
      } else {
        stack.push({ open: attributes.includes("open"), holds: false });
        deepest = Math.max(deepest, stack.length);
      }
    } else if (!close) {
      const href = /href="([^"]*)"/.exec(attributes)?.[1] ?? "";
      links.push(href);
      if (attributes.includes('aria-current="page"')) {
        current.push({ href, depth: stack.length });
        // Every branch around the page is open, and holds it.
        for (const branch of stack) branch.holds = branch.open;
        if (stack.some((branch) => !branch.open))
          current.push({ href: "(in a closed branch)", depth: -1 });
      }
    }
  }
  return { links, current, deepest, strayOpen };
}

/** What is wrong with one page's menu. */
function problems(url: string, html: string) {
  const found: string[] = [];
  const menu = menuOf(html);
  if (!menu) return ["it has no menu"];
  if (html.split(`id="${MENU}"`).length !== 2)
    found.push("its menu is written more than once");
  const { links, current, strayOpen } = read(menu);
  for (const section of sections)
    if (!menu.includes(`>${section.package}<`))
      found.push(`its menu does not name ${section.package}`);
  for (const [address] of pages)
    if (!links.includes(address))
      found.push(`its menu has no link to ${address}`);
  const marked = current.map(({ href }) => href);
  if (url !== "/404.html" && marked.join() !== url)
    found.push(`its menu marks ${marked.join() || "nothing"}, not ${url}`);
  if (strayOpen)
    found.push(`${strayOpen} branches are open that do not hold it`);
  return found;
}

describe("the site's menu", () => {
  test("every page has it once, with every package and page, and marks the reader's page", () => {
    expect(pages.length).toBeGreaterThan(200);
    const wrong = pages.flatMap(([url, html]) =>
      problems(url, html).map((problem) => `${url}: ${problem}`),
    );
    expect(wrong).toEqual([]);
    expect(problems("/404.html", built.get("404.html") as string)).toEqual([]);
  });

  test("a page whose menu lost its marker, a link or its menu is caught", () => {
    const [url, html] = pages.find(([one]) => one === "/security/bans/")!;
    expect(problems(url, html)).toEqual([]);
    expect(problems(url, html.replace(' aria-current="page"', ""))).toEqual([
      "its menu marks nothing, not /security/bans/",
      "2 branches are open that do not hold it",
    ]);
    expect(
      problems(url, html.replace('<a href="/cache/quick-start/"', "<a")),
    ).toEqual(["its menu has no link to /cache/quick-start/"]);
    expect(problems(url, html.replace("<details>", "<details open>"))).toEqual([
      "1 branches are open that do not hold it",
    ]);
    expect(problems(url, html.replace(`id="${MENU}"`, ""))).toEqual([
      "it has no menu",
    ]);
  });

  test("it nests package, group and page, and opens only the branch that holds the page", () => {
    const html = built.get("security/course/bans/index.html") as string;
    const { current, deepest } = read(menuOf(html));
    expect(current).toEqual([{ href: "/security/course/bans/", depth: 2 }]);
    expect(deepest).toBe(2);
    expect(menuOf(html)).toContain(
      '<details open=""><summary><span class="entry">@bunnery/security<small>Refuse bots and password guessing</small></span></summary>',
    );
    expect(menuOf(html)).toContain(
      '<details open=""><summary>The course</summary>',
    );
    // Every package, by area as on the home page, and its groups in its menu's order.
    const order = [
      ...menuOf(html).matchAll(/<summary>(?:<span class="entry">)?([^<]+)</g),
    ].map(([, title]) => title);
    expect(order).toEqual(
      AREAS.flatMap(({ id }) =>
        sections
          .filter(({ area }) => area === id)
          .flatMap((section) => [
            section.package,
            ...section.menu.map(({ title }) => title),
          ]),
      ),
    );
  });

  test("the site's own pages, search and the footer's links come with the packages", () => {
    const menu = menuOf(built.get("index.html") as string);
    const { links } = read(menu);
    expect(links.slice(0, 6)).toEqual([
      "/",
      "/start/",
      "/ai-agents/",
      "/words/",
      SEARCH,
      // The first package's first page: its overview.
      `/${sections.find(({ area }) => area === "requests")!.slug}/`,
    ]);
    expect(links).toContain(SITE.repo);
    expect(links).toContain("https://www.npmjs.com/org/bunnery");
    for (const caption of ["Build the API", "Guard the door", "Elsewhere"])
      expect(menu).toContain(`<span class="caption">${caption}</span>`);
  });

  test("it is built from levels of any depth", () => {
    const deep: MenuItem[] = [
      {
        title: "One",
        items: [
          {
            title: "Two",
            items: [
              { title: "Three", items: [{ title: "Four", url: "/four/" }] },
              { title: "Elsewhere", url: "/else/" },
            ],
          },
        ],
      },
      { title: "Closed", items: [{ title: "Page", url: "/page/" }] },
    ];
    const html = renderToStaticMarkup(
      createElement(Branch, { items: deep, here: "/four/" }),
    );
    expect(read(html)).toEqual({
      links: ["/four/", "/else/", "/page/"],
      current: [{ href: "/four/", depth: 3 }],
      deepest: 3,
      strayOpen: 0,
    });
    expect(html).toContain("<details><summary>Closed</summary>");
  });

  test("its toggle and its close button are labelled, and without popovers the toggle is a link to every guide", () => {
    for (const [url, html] of pages) {
      const toggle = /<button[^>]*class="tool menu-toggle[^"]*"[^>]*>/.exec(
        html,
      )?.[0];
      expect({ url, toggle }).toEqual({
        url,
        toggle: expect.stringMatching(
          /popoverTarget="site-menu" aria-label="Menu"/,
        ),
      });
      expect(html).toContain(
        `popoverTarget="${MENU}" popoverTargetAction="hide" aria-label="Close the menu" autofocus=""`,
      );
      expect(html).toMatch(
        /<a class="tool menu-link[^"]*" href="\/search\/">.*?<span>Menu<\/span><\/a>/,
      );
    }
    // The page it links to lists every guide, by package.
    const search = built.get("search/index.html") as string;
    const guides = pages
      .map(([url]) => url)
      .filter((url) =>
        sections.some(({ slug }) => url.startsWith(`/${slug}/`)),
      );
    expect(guides.filter((url) => !search.includes(`href="${url}"`))).toEqual(
      [],
    );
  });

  test("guides and the site's own pages have it beside them; home, search and the missing page open it from the header", () => {
    const beside = (html: string) =>
      /<div class="frame"><nav id="site-menu"/.test(html);
    const sided = (html: string) => html.includes("menu-toggle sided");
    for (const [url, html] of pages) {
      const full = url === "/" || url === SEARCH;
      expect({ url, beside: beside(html), sided: sided(html) }).toEqual({
        url,
        beside: !full,
        sided: !full,
      });
    }
    const missing = built.get("404.html") as string;
    expect([beside(missing), sided(missing)]).toEqual([false, false]);
  });
});
