/**
 * Machine translation on request in Chrome, over the REAL security app
 * (built in memory) beside a real `createSecurityApi()`, served in German
 * with an app's `i18n` whose fake translator answers `[DE] <English>`. At
 * 390 and 1440 px, with `prefers-reduced-motion` off and on, each run on a
 * fresh UI and instance:
 *
 * - the first screen shows its English, then its translations, posted once
 *   the rendering paused (`POST <basePath>/i18n/de/wanted`), with nothing
 *   animated and no sideways scroll;
 * - a second screen posts again, for its own keys only: no key is ever
 *   asked of the translator twice;
 * - the page loaded again shows the translations at once and posts nothing.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { RouterHandler } from "@bunnery/common";
import type { SecurityApi } from "@bunnery/security/control";
import type { AuthView, AuthViews } from "../../auth/e2e/browser";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DEFAULT_ENTRY } from "../../../lib/security/assets";
import { createSecurityUi } from "../../../lib/security/securityUi";
import { chromePath, openViews } from "../../auth/e2e/browser";
import { memorySecurityApi } from "../../security/server/helpers";

/** The two widths, a phone's and a desktop's. */
const SIZES = [
  [390, 844],
  [1440, 900],
] as const;

/** Each run: a width, and whether motion is reduced. */
const RUNS = SIZES.flatMap(([width], view) =>
  [false, true].map((reduced) => ({ width, view, reduced })),
);

/** What one run's UI recorded. */
interface Run {
  /** Its mount path. */
  readonly basePath: string;
  /** Every `POST …/wanted` its page sent. */
  readonly posts: string[];
  /** Every key its translator was asked for. */
  readonly asked: string[];
}

/**
 * Page-side, on every document: counts the animations started on the page
 * itself (its `<html>` and `<body>`), where the kit's language switch would
 * fade, in `window.__pageAnimations`.
 */
const COUNT_PAGE_ANIMATIONS = `(() => {
  window.__pageAnimations = 0;
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    if (this === document.documentElement || this === document.body) window.__pageAnimations++;
    return animate.apply(this, args);
  };
})()`;

/** Page-side: the text of the app's nav links. */
const NAV_TEXT = `[...document.querySelectorAll('[data-testid="nav"] a')].map((a) => a.textContent.trim())`;

describe.skipIf(chromePath === undefined)(
  `machine translation on request in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let app: BunHttpAdapter;
    let api: SecurityApi;
    let origin = "";
    let browser: AuthViews | undefined;
    const runs: Run[] = [];

    beforeAll(async () => {
      api = await memorySecurityApi({ basePath: "/sec-api" });
      app = new BunHttpAdapter(0, { logger: noopLogger });
      app.use(api.basePath, api.router);
      for (const [index] of RUNS.entries()) {
        const run: Run = { basePath: `/s${index}`, posts: [], asked: [] };
        const i18n = createI18n({
          locales: ["en", "de"],
          translate: fakeTranslator((request) => {
            run.asked.push(request.message);
            return `[DE] ${request.enValue}`;
          }),
        });
        const record: RouterHandler = (req, _res, next) => {
          if (req.method === "POST") run.posts.push(req.path);
          next();
        };
        const ui = createSecurityUi(
          {
            api,
            basePath: run.basePath,
            i18n,
            locale: "de",
            dev: true,
            logger: noopLogger,
            middleware: [record],
          },
          { entry: DEFAULT_ENTRY },
        );
        app.use(ui.basePath, ui.router);
        runs.push(run);
      }
      const server = await app.listen(0);
      origin = `http://127.0.0.1:${server.port}`;
      // The first request builds the bundle; later ones reuse it.
      const warm = await fetch(`${origin}${runs[0]!.basePath}`);
      if (warm.status !== 200)
        throw new Error(`the shell answered ${warm.status}`);
      browser = openViews(origin, "on-demand", SIZES);
      for (const page of browser.views) {
        await page.view.navigate("about:blank");
        await page.view.cdp("Page.addScriptToEvaluateOnNewDocument", {
          source: COUNT_PAGE_ANIMATIONS,
        });
      }
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
      api?.live.close();
      await app?.close();
      api?.close();
    }, 30_000);

    /** Waits until `script` is true in `page`, 20 s at most. */
    async function until(page: AuthView, script: string, what: string) {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (await page.evaluate<boolean>(script).catch(() => false)) return;
        await Bun.sleep(50);
      }
      throw new Error(
        `${what} never came at ${page.view.url}\nconsole:\n${page.console.slice(-20).join("\n")}`,
      );
    }

    for (const [index, { width, view, reduced }] of RUNS.entries()) {
      it(`at ${width} px, reduced motion ${reduced ? "on" : "off"}: English first, then the translations in place, one post per screen, none after a reload`, async () => {
        const page = browser!.views[view]!;
        const run = runs[index]!;
        await page.motion(reduced);
        // The page comes in English: nothing is translated yet.
        const shell = await (await fetch(`${origin}${run.basePath}/`)).text();
        expect(shell).not.toContain("[DE] ");
        expect(run.asked).toEqual([]);
        await page.view.navigate(`${origin}${run.basePath}/`);
        // The nav is drawn in English first, then in German as it arrives.
        await until(
          page,
          `${NAV_TEXT}.some((text) => text.startsWith("[DE] "))`,
          "the translated nav",
        );
        expect(run.posts.length).toBeGreaterThanOrEqual(1);
        expect(new Set(run.posts)).toEqual(
          new Set([`${run.basePath}/i18n/de/wanted`]),
        );
        const firstScreenPosts = run.posts.length;
        expect(
          await page.evaluate<boolean>(
            "document.documentElement.scrollWidth <= window.innerWidth",
          ),
        ).toBe(true);
        expect(await page.evaluate<number>("window.__pageAnimations")).toBe(0);

        // A second screen, opened from the nav: posts for its own keys.
        await page.evaluate(
          `[...document.querySelectorAll('[data-testid="nav"] a')].find((a) => a.getAttribute("href")?.endsWith("/bans")).click()`,
        );
        await until(
          page,
          `location.pathname.endsWith("/bans") && (document.querySelector("h1")?.textContent ?? "").startsWith("[DE] ")`,
          "the translated Bans screen",
        );
        expect(run.posts.length).toBeGreaterThan(firstScreenPosts);
        expect(new Set(run.asked).size).toBe(run.asked.length);
        expect(await page.evaluate<number>("window.__pageAnimations")).toBe(0);

        // Loaded again: the translations come with the page. First let
        // every request the screen made settle, so none is cut off by the
        // navigation (its keys would then rightly be asked again).
        let seen = -1;
        while (seen !== run.posts.length + run.asked.length) {
          seen = run.posts.length + run.asked.length;
          await Bun.sleep(600);
        }
        const before = run.posts.length;
        await page.view.navigate(`${origin}${run.basePath}/bans`);
        await until(
          page,
          `(document.querySelector("h1")?.textContent ?? "").startsWith("[DE] ")`,
          "the reloaded Bans screen",
        );
        await Bun.sleep(600);
        expect(run.posts.length).toBe(before);
        expect(new Set(run.asked).size).toBe(run.asked.length);
      }, 90_000);
    }
  },
);
