/** The built site in Chrome, as readers meet it. Skipped, visibly, without Chrome. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chromePath, openChrome } from "../scripts/chrome";
import type { Files } from "../src/build";
import { buildSite, closeSearch } from "../src/build";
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
const WIDTHS = [390, 768, 1440];

describe.skipIf(!chromePath)("in Chrome", () => {
  let files: Files;
  let server: ReturnType<typeof Bun.serve>;
  /** When set, the search index cannot be fetched. */
  let offline = false;
  /** When set, no page's Markdown copy can be fetched. */
  let noMarkdown = false;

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
  }, 60_000);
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
                if (node.matches("button, summary, .menu li a, .jobs a, .foot li a") && height < 40) small.add(node.outerHTML.slice(0, 80));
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

  test("the phone's menu and the page's contents open and close", async () => {
    await visit("/security/quick-start/", 390, async (view) => {
      // A details element animates open and shut, so each check waits for it to settle.
      const shown = (what: string, open: boolean) =>
        run(
          view,
          `await until(() => $("${what} nav").checkVisibility() === ${open})`,
        );
      await shown(".menu", false);
      await run(view, `$(".menu summary").click()`);
      await shown(".menu", true);
      await run(view, `$(".menu summary").click()`);
      await shown(".menu", false);
      await shown(".toc", false);
      await run(
        view,
        `$(".toc summary").click(); await until(() => $(".toc nav").checkVisibility()); $(".toc a").click()`,
      );
      expect(await run<string>(view, `return location.hash`)).toBe(
        "#1-make-a-project",
      );
    });
  });

  test("on a wide screen the menu and the contents are always open", async () => {
    await visit("/security/quick-start/", 1440, async (view) => {
      expect(
        await run<boolean[]>(
          view,
          `return [".menu nav", ".toc nav"].map((one) => $(one).checkVisibility())`,
        ),
      ).toEqual([true, true]);
      expect(
        await run<string>(
          view,
          `return $(".menu [aria-current=page]").textContent`,
        ),
      ).toBe("Quick start");
    });
  });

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

  test("with less motion asked for, nothing moves", async () => {
    const moving = async (motion: string) =>
      visit(
        "/security/quick-start/",
        390,
        (view) =>
          run<number>(
            view,
            `$(".menu summary").click();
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

  test("without JavaScript, every word is there, search is a form and the menu still opens", async () => {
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
        const menu = `document.querySelector(".menu nav").checkVisibility()`;
        expect(await ask(menu)).toBe(false);
        const [x, y] = (await ask(
          `(({ x, y, width, height }) => [x + width / 2, y + height / 2])(document.querySelector(".menu summary").getBoundingClientRect())`,
        )) as [number, number];
        for (const type of ["mousePressed", "mouseReleased"])
          await view.cdp("Input.dispatchMouseEvent", {
            type,
            x,
            y,
            button: "left",
            clickCount: 1,
          });
        // It animates open: ask again for up to two seconds.
        let open = false;
        for (let turn = 0; turn < 40 && !open; turn++) {
          open = (await ask(menu)) as boolean;
          if (!open) await Bun.sleep(50);
        }
        expect(open).toBe(true);
      },
      {},
      false,
    );
  });
});
