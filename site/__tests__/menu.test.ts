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

/** How the menu of one page is built: its links, where the page is marked, and how many branches start closed. */
function read(menu: string) {
  const links: string[] = [];
  const current: { href: string; depth: number }[] = [];
  let depth = 0;
  let deepest = 0;
  let closed = 0;
  for (const [, close, tag, attributes] of menu.matchAll(
    /<(\/?)(details|a)\b([^>]*)>/g,
  )) {
    if (tag === "details") {
      if (close) depth--;
      else {
        deepest = Math.max(deepest, ++depth);
        if (!/\sopen(?:="")?(?:\s|$)/.test(attributes)) closed++;
      }
    } else if (!close) {
      const href = /href="([^"]*)"/.exec(attributes)?.[1] ?? "";
      links.push(href);
      if (attributes.includes('aria-current="page"'))
        current.push({ href, depth });
    }
  }
  return { links, current, deepest, closed };
}

/** What is wrong with one page's menu. */
function problems(url: string, html: string) {
  const found: string[] = [];
  const menu = menuOf(html);
  if (!menu) return ["it has no menu"];
  if (html.split(`id="${MENU}"`).length !== 2)
    found.push("its menu is written more than once");
  const { links, current, closed } = read(menu);
  for (const section of sections)
    if (!menu.includes(`>${section.package}<`))
      found.push(`its menu does not name ${section.package}`);
  for (const [address] of pages)
    if (!links.includes(address))
      found.push(`its menu has no link to ${address}`);
  const marked = current.map(({ href }) => href);
  if (url !== "/404.html" && marked.join() !== url)
    found.push(`its menu marks ${marked.join() || "nothing"}, not ${url}`);
  if (closed) found.push(`${closed} branches start closed`);
  if (!new RegExp(`<div class="frame"><nav id="${MENU}"`).test(html))
    found.push("its menu is not beside the page");
  return found;
}

describe("the site's menu", () => {
  test("every page has it once, beside the page, with every package and page open, and marks the reader's page", () => {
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
    ]);
    expect(
      problems(url, html.replace('<a href="/cache/quick-start/"', "<a")),
    ).toEqual(["its menu has no link to /cache/quick-start/"]);
    // A branch that starts closed, as every branch but the page's did before.
    expect(
      problems(url, html.replace('<details open="">', "<details>")),
    ).toEqual(["1 branches start closed"]);
    const branches = menuOf(html).split('<details open="">').length - 1;
    expect(branches).toBeGreaterThan(50);
    expect(
      problems(url, html.replaceAll('<details open="">', "<details>")),
    ).toEqual([`${branches} branches start closed`]);
    // A menu written outside the frame, as home and search had it before.
    expect(
      problems(
        url,
        html.replace(
          `<div class="frame"><nav id="${MENU}"`,
          `<nav id="${MENU}"`,
        ),
      ),
    ).toEqual(["its menu is not beside the page"]);
    expect(problems(url, html.replace(`id="${MENU}"`, ""))).toEqual([
      "it has no menu",
    ]);
  });

  test("it nests package, group and page, every branch open", () => {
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
      closed: 0,
    });
    // A branch away from the page starts open too.
    expect(html).toContain('<details open=""><summary>Closed</summary>');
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

  test("its toggle leads the header, on the left, before the site's name", () => {
    /** The header's controls, by class, in their order. */
    const order = (html: string) => {
      const header =
        /<header class="top">(.*?)<\/header>/s.exec(html)?.[1] ?? "";
      return [
        ...header.matchAll(/<(?:a|button|form)\s[^>]*class="([^"]+)"/g),
      ].map(([, name]) => name);
    };
    const leads = (html: string) => {
      const found = order(html);
      return (
        found[0] === "tool menu-toggle" &&
        found[1] === "tool menu-link" &&
        found[2] === "brand"
      );
    };
    for (const [url, html] of pages)
      expect({ url, leads: leads(html) }).toEqual({ url, leads: true });
    const missing = built.get("404.html") as string;
    expect(leads(missing)).toBe(true);
    expect(order(missing)).toEqual([
      "tool menu-toggle",
      "tool menu-link",
      "brand",
      "find",
      "tool find-link",
      "tool",
    ]);
    // The control: the toggle moved to the right end, where it was, is caught.
    const toggle =
      /<button[^>]*class="tool menu-toggle"[^>]*>.*?<\/button>/s.exec(
        missing,
      )![0];
    expect(
      leads(
        missing.replace(toggle, "").replace("</header>", `${toggle}</header>`),
      ),
    ).toBe(false);
  });
});
