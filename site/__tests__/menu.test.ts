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
// Four test files build the site at once. At 914 pages each build took 58 s
// on this 16-core machine at a load of 20 to 44 (measured 2026-12-30); at a
// load of 64, beside another build, all four ran past 180 s. 300 s.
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
}, 300_000);
afterAll(() => closeSearch());

/** The menu's own HTML. */
const menuOf = (html: string) => {
  const start = html.indexOf(`<nav id="${MENU}"`);
  return start < 0 ? "" : html.slice(start, html.indexOf("</nav>", start));
};

/** How the menu of one page is built: its links, where the page is marked, how many branches start closed, and which. */
function read(menu: string) {
  const links: string[] = [];
  const current: { href: string; depth: number }[] = [];
  /** Each branch's summary, and whether it starts open. */
  const branches: { title: string; open: boolean }[] = [];
  let depth = 0;
  let deepest = 0;
  let closed = 0;
  for (const [, close, tag, attributes, title] of menu.matchAll(
    /<(\/?)(details|a)\b([^>]*)>(?:<summary>(?:<span class="entry">)?([^<]*))?/g,
  )) {
    if (tag === "details") {
      if (close) depth--;
      else {
        deepest = Math.max(deepest, ++depth);
        const open = /\sopen(?:="")?(?:\s|$)/.test(attributes);
        if (!open) closed++;
        branches.push({ title: title ?? "", open });
      }
    } else if (!close) {
      const href = /href="([^"]*)"/.exec(attributes)?.[1] ?? "";
      links.push(href);
      if (attributes.includes('aria-current="page"'))
        current.push({ href, depth });
    }
  }
  return { links, current, deepest, closed, branches };
}

/** The package whose pages hold an address, if any. */
const packageAt = (url: string) =>
  sections.find(({ slug }) => url.startsWith(`/${slug}/`))?.package;

/** What is wrong with one page's menu. */
function problems(url: string, html: string) {
  const found: string[] = [];
  const menu = menuOf(html);
  if (!menu) return ["it has no menu"];
  if (html.split(`id="${MENU}"`).length !== 2)
    found.push("its menu is written more than once");
  const { links, current, branches } = read(menu);
  for (const section of sections)
    if (!menu.includes(`>${section.package}<`))
      found.push(`its menu does not name ${section.package}`);
  for (const [address] of pages)
    if (!links.includes(address))
      found.push(`its menu has no link to ${address}`);
  const marked = current.map(({ href }) => href);
  if (url !== "/404.html" && marked.join() !== url)
    found.push(`its menu marks ${marked.join() || "nothing"}, not ${url}`);
  // The reader's own package starts open, every other package closed, and
  // every group inside a package open, so opening a package shows its pages.
  const own = packageAt(url);
  const packages = new Set(sections.map((section) => section.package));
  const wrongOpen = branches.filter(
    ({ title, open }) => packages.has(title) && open !== (title === own),
  );
  if (wrongOpen.length > 0)
    found.push(
      `its menu starts ${wrongOpen.map(({ title, open }) => `${title} ${open ? "open" : "closed"}`).join(", ")}`,
    );
  const shut = branches.filter(
    ({ title, open }) => !packages.has(title) && !open,
  ).length;
  if (shut) found.push(`${shut} groups start closed`);
  if (!new RegExp(`<div class="frame"><nav id="${MENU}"`).test(html))
    found.push("its menu is not beside the page");
  return found;
}

describe("the site's menu", () => {
  test("every page has it once, beside the page, with every package and page in it, its own package open, and marks the reader's page", () => {
    expect(pages.length).toBeGreaterThan(200);
    const wrong = pages.flatMap(([url, html]) =>
      problems(url, html).map((problem) => `${url}: ${problem}`),
    );
    expect(wrong).toEqual([]);
    expect(problems("/404.html", built.get("404.html") as string)).toEqual([]);
    // It reads every page: 1.9 s on a quiet 16-core machine at 914 pages.
  }, 30_000);

  test("a page whose menu lost its marker, a link or its menu is caught", () => {
    const [url, html] = pages.find(([one]) => one === "/security/bans/")!;
    expect(problems(url, html)).toEqual([]);
    expect(problems(url, html.replace(' aria-current="page"', ""))).toEqual([
      "its menu marks nothing, not /security/bans/",
    ]);
    expect(
      problems(url, html.replace('<a href="/cache/quick-start/"', "<a")),
    ).toEqual(["its menu has no link to /cache/quick-start/"]);
    // Its own package closed, and so every group in it with the old rule's markup.
    const own =
      '<details open=""><summary><span class="entry">@bunnery/security<';
    expect(
      problems(url, html.replace(own, own.replace(' open=""', ""))),
    ).toEqual(["its menu starts @bunnery/security closed"]);
    // Another package open, as every package was before.
    const other = '<details><summary><span class="entry">@bunnery/jobs<';
    expect(html).toContain(other);
    expect(
      problems(
        url,
        html.replace(other, other.replace("<details>", '<details open="">')),
      ),
    ).toEqual(["its menu starts @bunnery/jobs open"]);
    // A group that starts closed.
    expect(
      problems(
        url,
        html.replace(
          '<details open=""><summary>The course</summary>',
          "<details><summary>The course</summary>",
        ),
      ),
    ).toEqual(["1 groups start closed"]);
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

  test("it nests package, group and page, its own package and every group open", () => {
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
    expect(links.slice(0, 7)).toEqual([
      "/",
      "/start/",
      // A page under Start follows it.
      "/start/new-app/",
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
      { title: "Open", items: [{ title: "Page", url: "/page/" }] },
      {
        title: "Folded",
        folded: true,
        items: [{ title: "Other", items: [{ title: "Far", url: "/far/" }] }],
      },
      {
        title: "Folded here",
        folded: true,
        items: [{ title: "Near", items: [{ title: "Here", url: "/near/" }] }],
      },
    ];
    const html = renderToStaticMarkup(
      createElement(Branch, { items: deep, here: "/four/" }),
    );
    const { branches, ...shape } = read(html);
    expect(shape).toEqual({
      links: ["/four/", "/else/", "/page/", "/far/", "/near/"],
      current: [{ href: "/four/", depth: 3 }],
      deepest: 3,
      closed: 2,
    });
    // A branch away from the page starts open, unless it is folded; a folded
    // one holding the page opens, wherever the page sits in it.
    expect(branches).toEqual([
      { title: "One", open: true },
      { title: "Two", open: true },
      { title: "Three", open: true },
      { title: "Open", open: true },
      { title: "Folded", open: false },
      { title: "Other", open: true },
      { title: "Folded here", open: false },
      { title: "Near", open: true },
    ]);
    const near = renderToStaticMarkup(
      createElement(Branch, { items: deep, here: "/near/" }),
    );
    expect(read(near).branches.at(-2)).toEqual({
      title: "Folded here",
      open: true,
    });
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
