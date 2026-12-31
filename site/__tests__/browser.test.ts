/** The built site in Chrome, as readers meet it. Skipped, visibly, without Chrome. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chromePath, openChrome } from "../scripts/chrome";
import type { Files } from "../src/build";
import { buildSite, closeSearch } from "../src/build";
import { SEARCH_HINTS } from "../src/layout";
import { answer } from "../src/serve";

const PAGES = [
  "/",
  "/security/",
  "/security/quick-start/",
  "/security/rate-limits/",
  "/common/typed-routes/",
  "/common/validation-libraries/",
  "/ai-agents/",
  "/common/ai-agents/",
  "/search/",
  "/nothing/",
];
const WIDTHS = [390, 768, 1024, 1440];

describe.skipIf(!chromePath)("in Chrome", () => {
  let files: Files;
  let server: ReturnType<typeof Bun.serve>;
  /** When set, the search index cannot be fetched. */
  let offline = false;
  /** When set, no page's Markdown copy can be fetched. */
  let noMarkdown = false;

  // Four test files build the site at once. At 914 pages each build took 58 s
  // on this 16-core machine at a load of 20 to 44 (measured 2026-12-30); at a
  // load of 64, beside another build, all four ran past 180 s. 300 s.
  beforeAll(async () => {
    files = await buildSite();
    server = Bun.serve({
      port: 0,
      fetch: (request) =>
        (offline && request.url.includes("/pagefind/")) ||
        (noMarkdown && new URL(request.url).pathname.endsWith(".md"))
          ? new Response(null, { status: 503 })
          : answer(files, request),
    });
  }, 300_000);
  afterAll(async () => {
    await closeSearch();
    await server.stop(true);
  });

  /** A window with its own settings, closed when `use` ends. */
  async function visit<T>(
    path: string,
    width: number,
    use: (view: Bun.WebView) => Promise<T>,
    media: Record<string, string> = {},
    script = true,
  ) {
    const view = await openChrome(width, 900);
    try {
      await view.cdp("Emulation.setEmulatedMedia", {
        features: Object.entries(media).map(([name, value]) => ({
          name,
          value,
        })),
      });
      await view.cdp("Emulation.setScriptExecutionDisabled", {
        value: !script,
      });
      await view.navigate(new URL(path, server.url).href);
      return await use(view);
    } finally {
      view.close();
    }
  }
  /** Runs `body` in the page. Waits at most 5 s for a `return` that is not empty. */
  const run = <T>(view: Bun.WebView, body: string) =>
    view.evaluate<T>(`(async () => {
      const $ = (selector) => document.querySelector(selector);
      const until = async (check) => {
        for (let turn = 0; turn < 250; turn++) {
          const value = check();
          if (value) return value;
          await new Promise((next) => setTimeout(next, 20));
        }
        throw new Error("It never came: " + check);
      };
      ${body}
    })()`);

  test.each(WIDTHS)(
    "every page fits and can be read, %i px wide, in both themes",
    async (width) => {
      for (const theme of ["light", "dark"])
        for (const path of PAGES) {
          const found = await visit(
            path,
            width,
            (view) =>
              run<{
                sideways: number;
                shift: number;
                faint: string[];
                small: string[];
              }>(
                view,
                `
              await document.fonts.ready;
              const rgb = (color) => {
                const parts = color.match(/[\\d.]+/g).map(Number);
                // color-mix() gives color(srgb r g b / a), with channels from 0 to 1.
                return color.startsWith("color(") ? [...parts.slice(0, 3).map((v) => v * 255), parts[3]] : parts;
              };
              const light = (color) => {
                const [r, g, b] = rgb(color).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
              };
              const ground = (node) => {
                for (; node; node = node.parentElement) {
                  const color = getComputedStyle(node).backgroundColor;
                  if ((rgb(color)[3] ?? 1) > 0) return color;
                }
                return "rgb(255, 255, 255)";
              };
              const faint = new Set(), small = new Set();
              for (const node of document.querySelectorAll("body *")) {
                if (!node.checkVisibility() || node.closest("svg")) continue;
                const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.data.trim());
                if (own) {
                  const [a, b] = [light(getComputedStyle(node).color), light(ground(node))].sort((x, y) => y - x);
                  if ((a + 0.05) / (b + 0.05) < 4.5) faint.add(node.outerHTML.slice(0, 80));
                }
                const { height } = node.getBoundingClientRect();
                if (node.matches("button, summary, .site-menu a, .jobs a, .foot li a") && height < 40) small.add(node.outerHTML.slice(0, 80));
              }
              const shift = await new Promise((done) => {
                let sum = 0;
                new PerformanceObserver((list) => {
                  for (const entry of list.getEntries()) sum += entry.value;
                }).observe({ type: "layout-shift", buffered: true });
                setTimeout(() => done(sum), 100);
              });
              const { scrollWidth, clientWidth } = document.documentElement;
              return { sideways: scrollWidth - clientWidth, shift, faint: [...faint], small: [...small] };
              `,
              ),
            { "prefers-color-scheme": theme },
          );
          expect({ path, theme, ...found, shift: found.shift < 0.1 }).toEqual({
            path,
            theme,
            sideways: 0,
            shift: true,
            faint: [],
            small: [],
          });
        }
    },
    60_000,
  );

  test("the page's contents open on a phone, and a heading it links to lands below the header", async () => {
    await visit(
      "/security/quick-start/",
      390,
      async (view) => {
        await run(view, `await until(() => !$(".toc nav").checkVisibility())`);
        await run(
          view,
          `$(".toc summary").click(); await until(() => $(".toc nav").checkVisibility()); $(".toc a").click()`,
        );
        expect(await run<string>(view, `return location.hash`)).toBe(
          "#1-make-a-project",
        );
        // The header stays in view, with the menu's toggle, and the heading is not under it.
        expect(
          await run<unknown[]>(
            view,
            `const bar = () => $(".top").getBoundingClientRect();
           const heading = () => document.getElementById(location.hash.slice(1)).getBoundingClientRect();
           // With less motion asked for, the page jumps rather than scrolling smoothly.
           await until(() => scrollY > 0);
           return [bar().top, heading().top >= bar().bottom, heading().top < bar().bottom + 60, $(".menu-toggle").checkVisibility()]`,
          ),
        ).toEqual([0, true, true, true]);
      },
      { "prefers-reduced-motion": "reduce" },
    );
  }, 20_000);

  /** Waits until the menu is open, or shut, and its animation has ended. */
  const settled = (view: Bun.WebView, open: boolean) =>
    run(
      view,
      `await until(() => $("#site-menu").matches(":popover-open") === ${open} && !document.getAnimations().length)`,
    );

  test.each([390, 768])(
    "at %i px the menu is a drawer over the page: it opens on the page's branch and closes every way",
    async (width) => {
      await visit("/security/course/bans/", width, async (view) => {
        const focused = `return document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent`;
        // Closed, the toggle is the way in, at the header's left, in reach at the bottom of the page too.
        await run(
          view,
          `scrollTo({ top: document.body.scrollHeight, behavior: "instant" })`,
        );
        expect(
          await run(
            view,
            `await new Promise((done) => setTimeout(done, 100));
             const toggle = $(".menu-toggle").getBoundingClientRect();
             return [$("#site-menu").checkVisibility(), toggle.top >= 0 && toggle.bottom <= innerHeight, toggle.height >= 44, $(".menu-link").checkVisibility(),
               toggle.left < 20 && toggle.right <= $(".top .brand").getBoundingClientRect().left]`,
          ),
        ).toEqual([false, true, true, false, true]);
        const open = async () => {
          await run(view, `$(".menu-toggle").focus()`);
          await view.press("Enter");
          await settled(view, true);
        };
        await open();
        // It lies over the page from the left, the toggle's side, above a backdrop; the page behind holds still.
        expect(
          await run(
            view,
            `const box = $("#site-menu").getBoundingClientRect();
             return [box.left, box.top, box.height === innerHeight, box.width < innerWidth, getComputedStyle($("#site-menu"), "::backdrop").backgroundColor !== "rgba(0, 0, 0, 0)", getComputedStyle(document.documentElement).overflow]`,
          ),
        ).toEqual([0, 0, true, true, true, "hidden"]);
        // Its close button takes the toggle's place.
        expect(
          await run(
            view,
            `const [a, b] = [$(".site-menu-head .tool"), $(".menu-toggle")].map((one) => one.getBoundingClientRect());
             return Math.abs(a.left - b.left) <= 1 && Math.abs(a.top - b.top) <= 1`,
          ),
        ).toBe(true);
        // Focus moves in, onto the close button; the page's own package is
        // open and every other package closed, and the page's entry is in
        // view under its package's name, the page not moved.
        expect(await run<string>(view, focused)).toBe("Close the menu");
        expect(
          await run(
            view,
            `const here = $("#site-menu [aria-current=page]");
             const box = $(".site-menu-tree").getBoundingClientRect(), at = here.getBoundingClientRect();
             const inView = (node) => { const one = node.getBoundingClientRect(); return one.top >= box.top && one.bottom <= box.bottom; };
             const pack = [...document.querySelectorAll("#site-menu summary")].find((one) => one.textContent.startsWith("@bunnery/security"));
             return [here.textContent, inView(here), inView(pack), $(".site-menu-tree").scrollTop > 0,
               [...document.querySelectorAll("#site-menu details:not([open]) > summary .entry")].length === document.querySelectorAll("#site-menu summary .entry").length - 1,
               document.querySelectorAll("#site-menu details:not([open])").length, document.querySelectorAll("#site-menu details").length > 50]`,
          ),
        ).toEqual(["5. Bans", true, true, true, true, 12, true]);
        // Another package opens from the keyboard, its links follow in the
        // tab order, and it closes again.
        await run(
          view,
          `window.auth = [...document.querySelectorAll("#site-menu summary")].find((one) => one.textContent.startsWith("@bunnery/auth"));
           auth.focus()`,
        );
        await view.press("Enter");
        await run(
          view,
          `await until(() => auth.parentElement.open && auth.parentElement.querySelector("a").checkVisibility())`,
        );
        await view.press("Tab");
        expect(await run<string>(view, focused)).toBe("Overview");
        await run(view, `auth.focus()`);
        await view.press(" ");
        await run(
          view,
          `await until(() => !auth.parentElement.open && !auth.parentElement.querySelector("a").checkVisibility())`,
        );
        // Tab stays inside it, both ways round.
        await run(view, `$(".site-menu-head .tool").focus()`);
        await view.press("Tab", { modifiers: ["Shift"] });
        expect(await run<string>(view, focused)).toBe("npm");
        await view.press("Tab");
        expect(await run<string>(view, focused)).toBe("Close the menu");
        // Escape closes it, focus goes back to the toggle, and the page scrolls again.
        await view.press("Escape");
        await settled(view, false);
        expect(await run<string>(view, focused)).toBe("Menu");
        expect(
          await run<string>(
            view,
            `return getComputedStyle(document.documentElement).overflow`,
          ),
        ).toBe("visible");
        // So does the close button, then the toggle.
        await open();
        await view.press("Enter");
        await settled(view, false);
        expect(await run<string>(view, focused)).toBe("Menu");
        await open();
        await run(view, `$(".menu-toggle").click()`);
        await settled(view, false);
        // And a tap on the backdrop, beside the drawer.
        await open();
        await view.click(width - 10, 400);
        await settled(view, false);
        // Following a link closes it and goes there.
        await open();
        const next = new Promise<string>((done) => (view.onNavigated = done));
        expect(
          await run<boolean>(
            view,
            `$('#site-menu a[href="/security/course/try-it-safely/"]').click(); return $("#site-menu").matches(":popover-open")`,
          ),
        ).toBe(false);
        expect(await next).toEndWith("/security/course/try-it-safely/");
        // The new page may still be loading: wait for its menu.
        expect(
          await run<string>(
            view,
            `return await until(() => location.pathname.endsWith("/try-it-safely/") && $("#site-menu [aria-current=page]")?.textContent)`,
          ),
        ).toBe("6. Try it safely");
      });
    },
    30_000,
  );

  /** Where the menu stands on one page: a sidebar left of the page, or a drawer behind the toggle. */
  const placed = (view: Bun.WebView) =>
    run<{ sidebar: boolean; left: boolean; toggle: boolean; sideways: number }>(
      view,
      `const menu = $("#site-menu");
       const box = menu.getBoundingClientRect(), main = $("#main").getBoundingClientRect();
       return { sidebar: menu.checkVisibility() && getComputedStyle(menu).position === "sticky",
         left: box.right <= main.left && box.left >= 0,
         toggle: $(".menu-toggle").checkVisibility() || $(".menu-link").checkVisibility(),
         sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth }`,
    );

  test.each([960, 1024, 1440])(
    "at %i px the menu is a sidebar left of every page, with no toggle",
    async (width) => {
      for (const path of [
        "/",
        "/search/",
        "/nothing/",
        "/start/",
        "/security/",
        "/security/quick-start/",
      ])
        await visit(path, width, async (view) => {
          expect({ path, ...(await placed(view)) }).toEqual({
            path,
            sidebar: true,
            left: true,
            toggle: false,
            sideways: 0,
          });
        });
    },
    30_000,
  );

  test("one pixel under 60rem the menu is a drawer again, and a sidebar planted on the right is caught", async () => {
    await visit("/", 959, async (view) => {
      expect(await placed(view)).toEqual({
        sidebar: false,
        left: true,
        toggle: true,
        sideways: 0,
      });
    });
    await visit("/", 1024, async (view) => {
      // The control: the same sidebar, moved to the right of the page.
      await run(
        view,
        `const style = document.createElement("style");
         style.textContent = ".frame { grid-template-columns: minmax(0, 1fr) 16rem } .frame > .site-menu { order: 1 }";
         document.head.append(style); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`,
      );
      expect((await placed(view)).left).toBe(false);
    });
  }, 20_000);

  test("on a wide screen the menu is a sidebar beside the page and its contents, in view and scrolling on its own", async () => {
    await visit("/security/quick-start/", 1440, async (view) => {
      expect(
        await run<boolean[]>(
          view,
          `return ["#site-menu", ".toc nav", ".menu-toggle", ".menu-link"].map((one) => $(one).checkVisibility())`,
        ),
      ).toEqual([true, true, false, false]);
      expect(
        await run<string>(
          view,
          `return $("#site-menu [aria-current=page]").textContent`,
        ),
      ).toBe("Quick start");
      expect(
        await run(
          view,
          `const tree = $(".site-menu-tree");
           const before = $("#site-menu").getBoundingClientRect().top;
           // Half way down: at the very end the sidebar leaves with the end of its column, as a sticky one does.
           scrollTo({ top: $(".frame").offsetHeight / 2, behavior: "instant" }); await new Promise((done) => setTimeout(done, 100));
           return [scrollY > 0, tree.scrollHeight > tree.clientHeight, $("#site-menu").getBoundingClientRect().top === before, before === $(".top").getBoundingClientRect().bottom, $(".toc nav").checkVisibility()]`,
        ),
      ).toEqual([true, true, true, true, true]);
    });
    // Far down the long, open list, the page's entry is scrolled into view, and the page itself is not moved.
    for (const width of [1024, 1440])
      await visit("/security/reference/control-plane/", width, async (view) => {
        expect(
          await run(
            view,
            `const box = $(".site-menu-tree").getBoundingClientRect(), at = $("#site-menu [aria-current=page]").getBoundingClientRect();
             return [$(".site-menu-tree").scrollTop > 2000, at.top >= box.top && at.bottom <= box.bottom, scrollY]`,
          ),
        ).toEqual([true, true, 0]);
      });
    // On the home page every package starts closed, and one opens and closes
    // from its summary, sliding open in about a fifth of a second.
    await visit("/", 1440, async (view) => {
      expect(
        await run(
          view,
          `const jobs = [...document.querySelectorAll("#site-menu summary")].find((one) => one.textContent.startsWith("@bunnery/jobs"));
           const closed = document.querySelectorAll("#site-menu details:not([open]) > summary .entry").length;
           const shut = !jobs.parentElement.open && !jobs.parentElement.querySelector("a").checkVisibility();
           jobs.click(); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
           const moving = document.getAnimations().length;
           await until(() => jobs.parentElement.querySelector("a").checkVisibility() && !document.getAnimations().length);
           jobs.click(); await until(() => !jobs.parentElement.open && !jobs.parentElement.querySelector("a").checkVisibility());
           return [closed, shut, moving > 0]`,
        ),
      ).toEqual([13, true, true]);
    });
    // With reduced motion it opens at once, with nothing moving.
    await visit(
      "/",
      1440,
      async (view) => {
        expect(
          await run(
            view,
            `const jobs = [...document.querySelectorAll("#site-menu summary")].find((one) => one.textContent.startsWith("@bunnery/jobs"));
             jobs.click(); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
             return [jobs.parentElement.querySelector("a").checkVisibility(), document.getAnimations().length]`,
          ),
        ).toEqual([true, 0]);
      },
      { "prefers-reduced-motion": "reduce" },
    );
  }, 30_000);

  test("without popovers, the toggle is a link to every guide, and the sidebar still shows on a wide screen", async () => {
    // Chrome has popovers, so the style sheet is read the way a browser without them reads it.
    const without = (view: Bun.WebView, has: string) =>
      run(
        view,
        `const link = $("link[rel=stylesheet], style[data-sheet]");
         window.sheet ??= await (await fetch(link.href)).text();
         const style = document.createElement("style");
         style.dataset.sheet = "";
         style.textContent = window.sheet.replaceAll("selector(:popover-open)", ${JSON.stringify(has)});
         link.replaceWith(style); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`,
      );
    const seen = `return [$(".menu-toggle").checkVisibility(), $(".menu-link").checkVisibility(), $(".menu-link").getAttribute("href"), $("#site-menu").checkVisibility()]`;
    await visit("/security/quick-start/", 390, async (view) => {
      // The control: the same steps, with the check the browser passes left as it is.
      await without(view, "selector(:popover-open)");
      expect(await run(view, seen)).toEqual([true, false, "/search/", false]);
      await without(view, "selector(:no-such-thing)");
      expect(await run(view, seen)).toEqual([false, true, "/search/", false]);
    });
    await visit("/security/quick-start/", 1440, async (view) => {
      await without(view, "selector(:no-such-thing)");
      expect(await run(view, seen)).toEqual([false, false, "/search/", true]);
    });
  }, 20_000);

  test("tabs work with the arrow keys, and the choice is kept", async () => {
    await visit("/security/rate-limits/", 1440, async (view) => {
      const chosen = `return [...document.querySelectorAll(".tab")].filter((tab) => !tab.hidden).map((tab) => tab.ariaLabel).join()`;
      expect(await run<string>(view, chosen)).toBe("Bun.serve");
      await run(view, `$("[role=tab]").focus()`);
      await view.press("ArrowLeft");
      expect(await run<string>(view, chosen)).toBe("NestJS");
      await view.press("ArrowRight");
      await view.press("ArrowRight");
      expect(await run<string>(view, chosen)).toBe("bun-common");
      await view.reload();
      expect(await run<string>(view, chosen)).toBe("bun-common");
    });
  });

  test("a type opens from the keyboard, hides with Escape, and is never copied", async () => {
    await visit("/security/rate-limits/", 1440, async (view) => {
      const tip = `return [...document.querySelectorAll(".tip")].filter((one) => one.checkVisibility()).map((one) => one.textContent).join()`;
      await run(view, `document.querySelectorAll(".type")[2].focus()`);
      expect(await run<string>(view, tip)).toBe("LimitRule.limit: number");
      await view.press("Escape");
      // It fades out.
      await run(
        view,
        `await until(() => ![...document.querySelectorAll(".tip")].some((one) => one.checkVisibility()))`,
      );
      const copied = await run<string>(
        view,
        `let copied; navigator.clipboard.writeText = async (text) => { copied = text };
         const figure = $(".tip").closest("figure"); figure.querySelector("button").click();
         return until(() => copied)`,
      );
      expect(copied).toContain(
        '{ id: "login", limit: 3, window: "1m", routes: ["POST /login"] },',
      );
      expect(copied).not.toContain("LimitRule");
    });
  });

  test("the theme button changes the colours, and the next page keeps them", async () => {
    await visit(
      "/",
      1440,
      async (view) => {
        const ground = `return getComputedStyle(document.body).backgroundColor`;
        const before = await run<string>(view, ground);
        await run(
          view,
          `$("[data-theme-button]").click(); await until(() => document.documentElement.dataset.theme === "dark")`,
        );
        expect(await run<string>(view, ground)).not.toBe(before);
        await view.navigate(new URL("/security/", server.url).href);
        expect(await run<string>(view, ground)).not.toBe(before);
      },
      { "prefers-color-scheme": "light" },
    );
  });

  test("search: what it asks, what it finds, and what it says when it cannot", async () => {
    await visit("/", 1440, async (view) => {
      const look = (words: string) =>
        run<number>(
          view,
          `$("#find").value = ${JSON.stringify(words)}; $("#find").dispatchEvent(new Event("input"));
           return document.querySelectorAll(".waiting").length`,
        );
      const says = (text: string) =>
        run(
          view,
          `await until(() => $(".found p")?.textContent.includes(${JSON.stringify(text)}))`,
        );
      const fetched = () =>
        run<number>(
          view,
          `return performance.getEntriesByType("resource").filter(({ name }) => /assets.search|pagefind/.test(name)).length`,
        );
      expect(await fetched()).toBe(0);

      await view.press("/");
      await says("Say what you want to do");
      expect(await run<string>(view, `return document.activeElement.id`)).toBe(
        "find",
      );
      offline = true;
      expect(await look("password")).toBe(3);
      await says("Search did not load");
      offline = false;
      await run(view, `$(".found ul button").click()`);
      // Counts follow the content, so only the shape is checked here.
      await says("page");
      // Pagefind matches an indexed word that starts the query's word, so
      // random letters are not safe ("qxjvwzk" found "q:"), and neither is
      // every real word: once the reference pages came, "xylophonist" found
      // "x" and "xy". A word that finds nothing today is; if a new page
      // makes it match, pick another the same way.
      await look("snollygoster");
      await says("Nothing matches “snollygoster”");
      await look("password attempts");
      await says("page");
      await run(
        view,
        `await until(() => $(".found li a")); $("#find").focus()`,
      );
      // Which page ranks first follows the content; the keys do not.
      const first = await run<string>(
        view,
        `return $(".found li a").getAttribute("href")`,
      );
      await view.press("ArrowDown");
      expect(
        await run<boolean>(
          view,
          `return document.activeElement === $(".found li a")`,
        ),
      ).toBe(true);
      await view.press("Escape");
      await run(view, `await until(() => !$(".found").checkVisibility())`);
      await run(view, `$("#find").focus()`);
      const next = new Promise<string>((done) => (view.onNavigated = done));
      await view.press("Enter");
      expect(await next).toEndWith(first);
    });
  }, 30_000);

  test("the search page searches the words it was sent", async () => {
    await visit("/search/?q=password", 390, async (view) => {
      await run(
        view,
        `await until(() => /^\\d+ pages?$/.test($(".found p")?.textContent ?? ""))`,
      );
      // Which pages rank in the first eight follows the content; that the
      // words were searched does not.
      expect(
        await run<number>(
          view,
          `return document.querySelectorAll(".found li a").length`,
        ),
      ).toBeGreaterThan(0);
      expect(await run<string>(view, `return $("#q").value`)).toBe("password");
    });
  });

  /** The page each of the header's examples is there to find. */
  const HINT_FINDS: Record<string, string> = {
    "Limit login attempts": "/security/quick-start/",
    "Retry a failed job with backoff": "/jobs/retries/",
    "Call your API with a typed client": "/client/quick-start/",
    "Build a NestJS API on Bun": "/nest/quick-start/",
    "Ban an IP after failed logins": "/security/bans/",
    "Schedule a job every night": "/jobs/how-to/run-a-task-every-night/",
    "Encrypt whole requests": "/encryption/reference/requests/",
    "Validate a body with zod": "/common/validation/",
  };
  test("each example in the search field finds its guide", async () => {
    expect(Object.keys(HINT_FINDS).sort()).toEqual([...SEARCH_HINTS].sort());
    for (const hint of SEARCH_HINTS)
      await visit(
        `/search/?q=${encodeURIComponent(hint)}`,
        1440,
        async (view) => {
          // Which page ranks first follows the content: the guide is among the first eight.
          const found = await run<string[]>(
            view,
            `await until(() => /^\\d+ pages?$/.test($(".found p")?.textContent ?? ""));
           return [...document.querySelectorAll(".found li a")].map((a) => a.getAttribute("href"))`,
          );
          expect({ hint, found: found.includes(HINT_FINDS[hint]) }).toEqual({
            hint,
            found: true,
          });
        },
      );
  }, 60_000);

  test("the search field's examples change while it is left alone, never to a screen reader, and hold still with less motion", async () => {
    const watch = (motion: string) =>
      visit(
        "/",
        1440,
        (view) =>
          run<{
            first: string;
            changed: boolean;
            live: string | null;
            held: boolean;
          }>(
            view,
            `const field = $("#find");
             const first = field.placeholder;
             const changed = await new Promise((done) => {
               const end = setTimeout(() => done(false), 5000);
               const check = setInterval(() => {
                 if (field.placeholder !== first) { clearTimeout(end); clearInterval(check); done(true); }
               }, 50);
             });
             // With the focus in it, the example waits, whole.
             field.focus();
             await new Promise((next) => setTimeout(next, 500));
             const now = field.placeholder;
             await new Promise((next) => setTimeout(next, 1500));
             const held = field.placeholder === now && field.placeholder.endsWith("…");
             return { first, changed, live: field.getAttribute("aria-live") ?? field.closest("[aria-live]")?.getAttribute("aria-live") ?? null, held };`,
          ),
        { "prefers-reduced-motion": motion },
      );
    const first = `${SEARCH_HINTS[0]}…`;
    expect(await watch("no-preference")).toEqual({
      first,
      changed: true,
      live: null,
      held: true,
    });
    expect(await watch("reduce")).toEqual({
      first,
      changed: false,
      live: null,
      held: true,
    });
  }, 20_000);

  test("with less motion asked for, nothing moves", async () => {
    const moving = async (motion: string) =>
      visit(
        "/security/quick-start/",
        390,
        (view) =>
          run<number>(
            view,
            `$(".menu-toggle").click();
             return document.getAnimations().length + [...document.querySelectorAll("*")].filter((node) => getComputedStyle(node).transitionDuration.split(", ").some((time) => time !== "0s")).length`,
          ),
        { "prefers-reduced-motion": motion },
      );
    expect(await moving("no-preference")).toBeGreaterThan(0);
    expect(await moving("reduce")).toBe(0);
  });

  test("Copy page as Markdown copies the page's copy, from the keyboard too, and says when it cannot", async () => {
    await visit("/common/routing/", 390, async (view) => {
      await view.cdp("Browser.grantPermissions", {
        origin: server.url.origin,
        permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
      const button = `$("[data-copy-page]")`;
      const settles = (state: string) =>
        run<string>(
          view,
          `return await until(() => ${button}.dataset.state === ${JSON.stringify(state)} && ${button}.textContent)`,
        );
      const width = `return ${button}.getBoundingClientRect().width`;
      const before = await run<number>(view, width);
      await run(view, `${button}.focus()`);
      await view.press("Enter");
      expect(await settles("done")).toBe("Copied");
      expect(
        await run<string>(view, `return navigator.clipboard.readText()`),
      ).toBe(files.get("common/routing.md") as string);
      // Shorter words keep the button's width, so the link beside it stays put.
      expect(await run<number>(view, width)).toBe(before);
      expect(
        await run<string>(
          view,
          `return await until(() => !${button}.dataset.state && ${button}.textContent)`,
        ),
      ).toBe("Copy page as Markdown");

      noMarkdown = true;
      try {
        await run(view, `${button}.click()`);
        expect(await settles("failed")).toBe("Could not copy. Try again");
      } finally {
        noMarkdown = false;
      }
      // It says so in words, to a screen reader too, and can be tried again.
      expect(
        await run<string>(view, `return ${button}.getAttribute("aria-live")`),
      ).toBe("polite");
      await run(view, `await until(() => !${button}.dataset.state)`);
      await run(view, `${button}.click()`);
      expect(await settles("done")).toBe("Copied");
    });
    // Each message stays 2.5 s before the label comes back.
  }, 20_000);

  test("without JavaScript, every word is there, search is a form and the menu still opens and closes", async () => {
    await visit(
      "/security/rate-limits/",
      390,
      async (view) => {
        // With scripts off nothing can be awaited in the page: plain questions only.
        const ask = async (question: string) => {
          const answer = await view.cdp<{ result: { value: unknown } }>(
            "Runtime.evaluate",
            {
              expression: question,
              returnByValue: true,
            },
          );
          return answer.result.value;
        };
        const seen = await ask("document.body.innerText");
        for (const words of [
          "installSecurity(app, security)",
          "SecurityModule.forRoot",
          "Who is asking?",
        ])
          expect(seen).toContain(words);
        expect(seen).not.toContain("Copy");
        // The page's Markdown is still one link away.
        expect(
          await ask(
            `[...document.querySelectorAll(".page-tools > *")].filter((one) => one.checkVisibility()).map((one) => one.getAttribute("href"))`,
          ),
        ).toEqual(["/security/rate-limits.md"]);
        expect(
          await ask(`document.querySelector("#find").form.action`),
        ).toEndWith("/search/");
        // Its example is the first, and stays.
        expect(await ask(`document.querySelector("#find").placeholder`)).toBe(
          `${SEARCH_HINTS[0]}…`,
        );
        // The menu is a popover, which opens and closes with no script.
        const menu = `document.querySelector("#site-menu").checkVisibility()`;
        expect(await ask(menu)).toBe(false);
        const [x, y] = (await ask(
          `(({ x, y, width, height }) => [x + width / 2, y + height / 2])(document.querySelector(".menu-toggle").getBoundingClientRect())`,
        )) as [number, number];
        for (const type of ["mousePressed", "mouseReleased"])
          await view.cdp("Input.dispatchMouseEvent", {
            type,
            x,
            y,
            button: "left",
            clickCount: 1,
          });
        expect(await ask(menu)).toBe(true);
        expect(
          await ask(`document.activeElement.getAttribute("aria-label")`),
        ).toBe("Close the menu");
        await view.press("Escape");
        // It animates shut: ask again for up to two seconds.
        let open = true;
        for (let turn = 0; turn < 40 && open; turn++) {
          open = (await ask(menu)) as boolean;
          if (open) await Bun.sleep(50);
        }
        expect(open).toBe(false);
      },
      {},
      false,
    );
  });
});
