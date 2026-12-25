/**
 * End-to-end, languages: the jobs UI, the security UI and the docs viewer
 * in headless Chrome (`Bun.WebView`), served and mounted, in the two
 * pseudo-locales and in languages of the host's own.
 *
 * - **en-XA** (accented, bracketed, a third longer): every word a page
 *   shows comes from a message (it carries the ⟦…⟧ mark), apart from data,
 *   the API's own words (marked `lang="en"`) and the known gaps in
 *   {@link KNOWN_UNMARKED}; and no text is cut off.
 * - **ar-XB** (English, right to left): `<html>` has `dir="rtl"`, the side
 *   menu is on the right, a field's text runs right to left, the icons that
 *   point along the reading direction (`data-mirror`) are mirrored and no
 *   other is, and the security UI's accessibility checks (landmarks, names,
 *   contrast in both themes, no sideways scroll) pass.
 * - **The shell**: with `locale: "auto"`, the page is answered in the
 *   negotiated language with `Vary: Accept-Language`, preloads the
 *   built-in translation it needs (with its integrity) and none it does
 *   not, and serves the host's messages at `<basePath>/i18n/<locale>.json`.
 * - **Switching**: the picker switches the page's language and direction
 *   at once, and the choice is kept across a visit.
 * - **Problems**: the API's own English detail is marked `lang="en"` and
 *   `data-untranslated`, in English and under a French heading.
 * - **A mount** sets `lang` and `dir` on its own element, never on the
 *   host's `<html>`, and `setLocale()` switches it.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { LocaleHost, LocaleUi } from "./host";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chromeProfile } from "../../jobs/e2e/profile";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  SETTLE_ANIMATIONS,
} from "../../security/e2e/a11yChecks";
import { chromePath, suiteName } from "../../security/e2e/harness";
import {
  CLIPPED,
  DIRECTION,
  FIELD_ALIGN,
  ICONS,
  unmarkedText,
  waitForSelector,
  waitUntil,
} from "./checks";
import { LOCALE_UIS, startLocaleHost } from "./host";

/**
 * Text a pseudo-locale page shows unmarked that is not data: each a known
 * gap, reported, which this list keeps visible. It only shrinks: a line
 * that no longer shows fails until it is deleted.
 */
const KNOWN_UNMARKED: Readonly<Record<LocaleUi, readonly string[]>> = {
  jobs: [
    // The side menu's labels come from the sections' metadata, not the
    // catalogues (reported to the bugs agent, 2026-12-25).
    "Overview",
    "Queues",
    "Workers",
    "Summoning",
    "Events",
    "API docs",
    "HTTP API",
    "WebSocket API",
    // The header's live status is built in English by
    // `app/jobs/layout/liveStatusInfo.ts` (reported to the bugs agent,
    // 2026-12-25).
    "Polling 5s · events: local · publishing: no",
  ],
  security: [],
  docs: [],
};

/**
 * Data each page shows: the UI's `title` (the host's option), the API's
 * mode, driver and namespace, the operator, the document's own words.
 */
function isData(ui: LocaleUi, text: string): boolean {
  switch (ui) {
    case "jobs":
      return (
        ["Jobs", "jobs", "memory"].includes(text) ||
        text.startsWith("ui-locales-e2e-")
      );
    case "security":
      return ["Security", "op"].includes(text);
    case "docs":
      return [
        "Pets",
        "GET",
        "/pets",
        "List the pets",
        "limit",
        "query",
      ].includes(text);
  }
}

/** What each UI's page shows once drawn. */
const READY: Readonly<Record<LocaleUi, string>> = {
  jobs: ".app-main h1",
  security: ".app-main h1",
  docs: ".docs-viewer h1, .docs-viewer h2",
};

/** The pages measured in each UI. */
const PAGES: Readonly<Record<LocaleUi, readonly string[]>> = {
  jobs: ["", "/queues", "/docs/http"],
  security: ["", "/lists", "/rules"],
  docs: [""],
};

/**
 * Pages whose words are mostly data: the jobs UI's API reference shows its
 * API's own document (paths, summaries, schema names), which the docs
 * viewer's case checks with a document of its own. They are measured for
 * clipping and direction, not for unmarked words.
 */
const DATA_PAGES = new Set(["/docs/http"]);

/** Landmarks the docs viewer has no use for: one screen, no menu. */
const DOCS_FRAMELESS = ["landmark: no nav", "landmark: no banner (header)"];

/** The direction facts {@link DIRECTION} returns. */
interface Direction {
  lang: string;
  dir: string;
  sideways: boolean;
  nav: { left: number; right: number } | null;
  main: { left: number; right: number } | null;
}

/** Page-side: sets the language picker to `tag`, as a reader's choice does. */
function pick(tag: string): string {
  return `(() => {
    const select = document.querySelector(".locale-picker-select");
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    set.call(select, ${JSON.stringify(tag)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`;
}

describe.skipIf(chromePath === undefined)(
  suiteName("languages in Chrome: pseudo-locales, right to left, switching"),
  () => {
    let host: LocaleHost;
    let view: Bun.WebView;
    let profile: ReturnType<typeof chromeProfile>;
    const pageConsole: string[] = [];

    beforeAll(async () => {
      host = await startLocaleHost();
      // Build each bundle before the browser asks.
      for (const ui of LOCALE_UIS) {
        expect((await fetch(`${host.origin}/${ui}-xa`)).status).toBe(200);
      }
      profile = chromeProfile("i18n-locales");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath!,
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 1440,
        height: 900,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
    }, 180_000);

    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await host?.close();
    }, 30_000);

    /** Opens `path`, waits for `selector`, then for animations to end. */
    async function open(path: string, selector: string): Promise<void> {
      await view.navigate(`${host.origin}${path}`);
      const shown = await view.evaluate<boolean>(waitForSelector(selector));
      if (!shown) {
        throw new Error(
          `${path}: ${selector} never appeared; page console:\n${pageConsole.slice(-20).join("\n")}`,
        );
      }
      await view.evaluate(SETTLE_ANIMATIONS);
    }

    for (const ui of LOCALE_UIS) {
      it(`${ui}, en-XA: every word is a message's, and none is cut off`, async () => {
        const unmarked = new Set<string>();
        const clipped: string[] = [];
        for (const page of PAGES[ui]) {
          await open(`/${ui}-xa${page}`, READY[ui]);
          const facts = await view.evaluate<Direction>(DIRECTION);
          expect(facts.lang).toBe("en-XA");
          expect(facts.dir).toBe("ltr");
          if (!DATA_PAGES.has(page)) {
            for (const text of await view.evaluate<string[]>(
              unmarkedText("document.body"),
            )) {
              unmarked.add(text);
            }
          }
          clipped.push(
            ...(await view.evaluate<string[]>(CLIPPED)).map(
              (line) => `${page || "/"}: ${line}`,
            ),
          );
        }
        const gaps = [...unmarked].filter((text) => !isData(ui, text));
        expect(gaps.sort()).toEqual([...KNOWN_UNMARKED[ui]].sort());
        // A visually hidden label is clipped on purpose.
        expect(
          clipped.filter((line) => !line.includes(".visually-hidden")),
        ).toEqual([]);
      }, 120_000);

      it(`${ui}, ar-XB: right to left, mirrored, and accessible`, async () => {
        const problems: string[] = [];
        for (const page of PAGES[ui]) {
          const at = page || "/";
          await open(`/${ui}-xb${page}`, READY[ui]);
          const facts = await view.evaluate<Direction>(DIRECTION);
          expect(facts.lang).toBe("ar-XB");
          expect(facts.dir).toBe("rtl");
          expect(facts.sideways).toBe(false);
          if (facts.nav !== null && facts.main !== null) {
            expect(facts.nav.left).toBeGreaterThanOrEqual(facts.main.right - 1);
          }
          for (const field of await view.evaluate<
            { align: string; dir: string }[]
          >(FIELD_ALIGN)) {
            expect(field.dir).toBe("rtl");
            expect(["start", "right"]).toContain(field.align);
          }
          const icons = await view.evaluate<{
            mirror: boolean[];
            others: boolean[];
          }>(ICONS);
          expect(icons.mirror.every(Boolean)).toBe(true);
          expect(icons.others.some(Boolean)).toBe(false);
          problems.push(
            ...(await view.evaluate<string[]>(CHECK_STRUCTURE))
              .filter(
                (line) => !(ui === "docs" && DOCS_FRAMELESS.includes(line)),
              )
              .map((line) => `${at}: ${line}`),
          );
          for (const theme of ["light", "dark"] as const) {
            await view.evaluate(
              `document.documentElement.setAttribute("data-theme", "${theme}")`,
            );
            problems.push(
              ...(await view.evaluate<string[]>(CHECK_CONTRAST)).map(
                (line) => `${at} ${theme}: ${line}`,
              ),
            );
          }
          await view.evaluate(
            `document.documentElement.setAttribute("data-theme", "light")`,
          );
          problems.push(
            ...(await view.evaluate<string[]>(CHECK_WIDTH)).map(
              (line) => `${at}: ${line}`,
            ),
          );
        }
        expect(problems).toEqual([]);
      }, 180_000);

      it(`${ui}, a language of the host's own: Arabic, right to left`, async () => {
        await open(`/${ui}-ar`, READY[ui]);
        const facts = await view.evaluate<Direction>(DIRECTION);
        expect(facts.lang).toBe("ar");
        expect(facts.dir).toBe("rtl");
        expect(facts.sideways).toBe(false);
      }, 60_000);

      it(`${ui}, the shell: negotiated, varied, and preloading only what it needs`, async () => {
        const answer = async (language: string) => {
          const response = await fetch(`${host.origin}/${ui}`, {
            headers: { "accept-language": language },
          });
          const html = await response.text();
          return {
            vary: response.headers.get("vary"),
            html: html.match(/<html[^>]*>/)?.[0],
            locales: [
              ...html.matchAll(
                /<link rel="modulepreload" href="([^"]+)"[^>]*>/g,
              ),
            ]
              .filter((match) => match[1].includes("/locale."))
              .map((match) => ({
                href: match[1],
                integrity: match[0].includes('integrity="sha384-'),
              })),
          };
        };
        const french = await answer("fr-CA,fr;q=0.9");
        expect(french.vary).toBe("Accept-Language");
        expect(french.html).toBe('<html lang="fr" dir="ltr">');
        // No built-in French: the host's French rides in the page.
        expect(french.locales).toEqual([]);
        const mirrored = await answer("ar-XB");
        expect(mirrored.vary).toBe("Accept-Language");
        expect(mirrored.html).toBe('<html lang="ar-XB" dir="rtl">');
        expect(mirrored.locales).toHaveLength(1);
        expect(mirrored.locales[0].href).toContain("locale.ar-XB-");
        expect(mirrored.locales[0].integrity).toBe(true);
        expect(
          (await fetch(`${host.origin}${mirrored.locales[0].href}`)).status,
        ).toBe(200);
        // Not offered: English, and nothing preloaded.
        const german = await answer("de");
        expect(german.html).toBe('<html lang="en" dir="ltr">');
        expect(german.locales).toEqual([]);
        // A fixed locale does not negotiate.
        expect(
          (await fetch(`${host.origin}/${ui}-xa`)).headers.get("vary"),
        ).toBeNull();
        // The host's messages for a language, and none for one not offered.
        const messages = await fetch(`${host.origin}/${ui}/i18n/fr.json`);
        expect(messages.status).toBe(200);
        expect(
          Object.keys((await messages.json()) as Record<string, string>),
        ).toContain("kit.error.retry");
        expect((await fetch(`${host.origin}/${ui}/i18n/de.json`)).status).toBe(
          404,
        );
      }, 60_000);
    }

    for (const ui of ["jobs", "security"] as const) {
      it(`${ui}: the picker switches language and direction, and the choice is kept`, async () => {
        await open(`/${ui}`, ".locale-picker-select");
        expect(
          await view.evaluate<string>(`document.documentElement.lang`),
        ).toBe("en");
        await view.evaluate(pick("ar-XB"));
        expect(
          await view.evaluate<boolean>(
            waitUntil(`document.documentElement.dir === "rtl"`),
          ),
        ).toBe(true);
        expect(
          await view.evaluate<string>(`document.documentElement.lang`),
        ).toBe("ar-XB");
        // Kept: the next visit opens in it, whatever Accept-Language says.
        await open(`/${ui}`, ".locale-picker-select");
        expect(
          await view.evaluate<boolean>(
            waitUntil(`document.documentElement.lang === "ar-XB"`),
          ),
        ).toBe(true);
        expect(
          await view.evaluate<string>(
            `document.querySelector(".locale-picker-select").value`,
          ),
        ).toBe("ar-XB");
        await view.evaluate(pick("en"));
        expect(
          await view.evaluate<boolean>(
            waitUntil(`document.documentElement.dir === "ltr"`),
          ),
        ).toBe(true);
      }, 60_000);
    }

    it("jobs: the API's English detail is marked as English, under an English or a French heading", async () => {
      const read = `(() => {
        const view = document.querySelector(".app-main .error-view");
        if (!view) return null;
        const title = view.querySelector(".error-view-title");
        const detail = view.querySelector("[data-untranslated]");
        return {
          page: document.documentElement.lang,
          title: title.textContent.trim(),
          detail: detail?.textContent.trim() ?? null,
          detailLang: detail?.getAttribute("lang") ?? null,
        };
      })()`;
      const errorOf = async (path: string) => {
        await open(path, ".app-main .error-view");
        return view.evaluate<Record<string, string | null>>(read);
      };
      expect(await errorOf("/jobs-en/queues/no-such-queue")).toEqual({
        page: "en",
        title: "Could not load the queue no-such-queue",
        detail: 'Queue "no-such-queue" was not found',
        detailLang: "en",
      });
      expect(await errorOf("/jobs-fr/queues/no-such-queue")).toEqual({
        page: "fr",
        title: "Impossible de charger la file no-such-queue",
        detail: 'Queue "no-such-queue" was not found',
        detailLang: "en",
      });
    }, 60_000);

    it("a mount: lang and dir on its own element, setLocale() switches it, the host's <html> untouched", async () => {
      await open(`/host-jobs`, "[data-bun-ui] h1");
      const facts = `(() => {
        const ui = document.querySelector("[data-bun-ui]");
        return {
          lang: ui.getAttribute("lang"),
          dir: ui.getAttribute("dir"),
          htmlLang: document.documentElement.getAttribute("lang"),
          htmlDir: document.documentElement.getAttribute("dir"),
          violations: window.__host.violations.length,
        };
      })()`;
      expect(await view.evaluate<Record<string, unknown>>(facts)).toEqual({
        lang: "en-XA",
        dir: "ltr",
        htmlLang: "en",
        htmlDir: null,
        violations: 0,
      });
      const unmarked = await view.evaluate<string[]>(
        unmarkedText(`document.querySelector("[data-bun-ui]")`),
      );
      expect(unmarked.filter((text) => !isData("jobs", text)).sort()).toEqual(
        [...KNOWN_UNMARKED.jobs].sort(),
      );
      await view.evaluate(`window.__host.ui.setLocale("ar-XB")`);
      expect(
        await view.evaluate<boolean>(
          waitUntil(
            `document.querySelector("[data-bun-ui]").getAttribute("dir") === "rtl"`,
          ),
        ),
      ).toBe(true);
      expect(await view.evaluate<Record<string, unknown>>(facts)).toEqual({
        lang: "ar-XB",
        dir: "rtl",
        htmlLang: "en",
        htmlDir: null,
        violations: 0,
      });
      const facing = await view.evaluate<Direction>(DIRECTION);
      expect(facing.sideways).toBe(false);
      if (facing.nav !== null && facing.main !== null) {
        expect(facing.nav.left).toBeGreaterThanOrEqual(facing.main.right - 1);
      }
    }, 60_000);

    it("negative control: planted English, clipped text and a flipped icon are each found", async () => {
      await open(`/jobs-xa`, READY.jobs);
      await view.evaluate(`(() => {
        const main = document.querySelector(".app-main");
        const p = document.createElement("p");
        p.textContent = "Planted English";
        main.append(p);
        const cut = document.createElement("span");
        cut.style.cssText = "display:inline-block;width:20px;overflow:hidden;white-space:nowrap";
        cut.textContent = "⟦Ƥļáñţéď ċûţ⟧";
        main.append(cut);
        const svg = [...document.querySelectorAll("svg")].find((el) => el.getClientRects().length > 0 && !el.closest("[data-mirror]"));
        svg.style.scale = "-1 1";
      })()`);
      expect(
        await view.evaluate<string[]>(unmarkedText("document.body")),
      ).toContain("Planted English");
      expect(
        (await view.evaluate<string[]>(CLIPPED)).some((line) =>
          line.includes("Ƥļáñţéď"),
        ),
      ).toBe(true);
      expect(
        (await view.evaluate<{ others: boolean[] }>(ICONS)).others.some(
          Boolean,
        ),
      ).toBe(true);
      // In a right-to-left page: an icon that should mirror and does not.
      await open(`/jobs-xb`, READY.jobs);
      await view.evaluate(`(() => {
        const icon = document.createElement("span");
        icon.setAttribute("data-mirror", "");
        icon.style.cssText = "display:inline-block;width:8px;height:8px;scale:none !important";
        document.querySelector(".app-main").append(icon);
      })()`);
      expect(
        (await view.evaluate<{ mirror: boolean[] }>(ICONS)).mirror,
      ).toContain(false);
    }, 60_000);
  },
);
