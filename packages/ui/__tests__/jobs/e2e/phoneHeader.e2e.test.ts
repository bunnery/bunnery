/**
 * End-to-end, the jobs header on a phone: the real app in headless Chrome
 * (`Bun.WebView`), measured. The header holds the title and the live status,
 * and on a backend that polls and only sees its own process's events the
 * status is long ("Polling 5s · events: local · publishing: no"). Neither
 * may give way: the title keeps its width (a short one on one line, a long
 * one on at most two lines, no word cut), and the status stays whole and
 * inside the screen, on the title's row when both fit and on a row of its
 * own when they do not. At a tablet's width and wider the phone rules do not
 * apply, and nothing is cut or off screen there either.
 *
 * happy-dom has no layout, so only a browser can check this. The negative
 * control is the header's rules before this check (a status that never
 * shrinks or wraps), planted into the page, which fails the same measure.
 *
 * With `PHONE_HEADER_SHOTS_DIR` set it saves a screenshot of the header at
 * each width, light and dark, and the measures beside them (to compare two
 * builds). Skips visibly without Chrome
 * (`BUN_CHROME_PATH` overrides the search).
 */
import type { JobsApi } from "@bunnery/jobs";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DEFAULT_ENTRY } from "../../../lib/jobs/assets";
import { createJobsUi } from "../../../lib/jobs/jobsUi";
import { chromeProfile } from "./profile";

/** Where Chrome may be, in search order. */
const CHROME_CANDIDATES = [
  process.env.BUN_CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((path): path is string => typeof path === "string" && path !== "");

const chromePath = CHROME_CANDIDATES.find((path) => existsSync(path));

/** Where to save the screenshots, when asked. */
const SHOTS_DIR = process.env.PHONE_HEADER_SHOTS_DIR;

/** The phone widths checked: a small phone up to a large one. */
const PHONES = [320, 360, 375, 390];

/** The wider widths, where the header is one row: a tablet and a laptop. */
const WIDE = [768, 1440];

/** Each UI's title, and its mount path. */
const TITLES = {
  /** A title of one short word, which must stay on one line. */
  short: { title: "Jobs", path: "/jobs" },
  /** A long title, which may take two lines but no more. */
  long: { title: "Transactional email jobs", path: "/email-jobs" },
} as const;

/** What {@link MEASURE} returns. */
interface HeaderMeasure {
  /** `innerWidth`. */
  viewport: number;
  /** The page's scroll width. */
  scrollWidth: number;
  /** The status's text. */
  statusText: string;
  /** The status's box: its left and right edges. */
  status: { left: number; right: number; top: number; bottom: number };
  /** Whether the badge's text is cut (wider or taller than its box). */
  statusCut: boolean;
  /** The title's rendered width. */
  titleWidth: number;
  /** The title's width on one line, unconstrained. */
  titleNatural: number;
  /** Its longest word's width. */
  titleLongestWord: number;
  /** How many lines the title takes. */
  titleLines: number;
  /** Whether the title's text is cut (by the two-line clamp). */
  titleCut: boolean;
  /** The title's box: its top and bottom. */
  titleBox: { top: number; bottom: number };
  /** The header's height. */
  headerHeight: number;
}

/**
 * Page-side: the header's title and live status, measured. A text's natural
 * width comes from a copy in the title's font, outside the layout.
 */
const MEASURE = `(() => {
  const title = document.querySelector(".app-header .app-brand-title");
  const status = document.querySelector('.app-header [data-testid="live-status"]');
  const badge = status.querySelector(".badge");
  const header = document.querySelector(".app-header");
  const style = getComputedStyle(title);
  const widthOf = (text) => {
    const probe = document.createElement("span");
    probe.textContent = text;
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;inset-inline-start:-9999px";
    probe.style.font = style.font;
    probe.style.letterSpacing = style.letterSpacing;
    document.body.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };
  const text = title.textContent;
  const lineHeight = parseFloat(style.lineHeight);
  const titleRect = title.getBoundingClientRect();
  const statusRect = status.getBoundingClientRect();
  const badgeText = badge.querySelector(".live-status-text") ?? badge;
  return {
    viewport: window.innerWidth,
    scrollWidth: document.scrollingElement.scrollWidth,
    statusText: status.textContent,
    status: { left: statusRect.left, right: statusRect.right, top: statusRect.top, bottom: statusRect.bottom },
    statusCut:
      badge.scrollWidth > badge.clientWidth + 1 ||
      badgeText.scrollHeight > badgeText.clientHeight + 1,
    titleWidth: titleRect.width,
    titleNatural: widthOf(text),
    titleLongestWord: Math.max(...text.split(/\\s+/).map(widthOf)),
    titleLines: Math.round(titleRect.height / lineHeight),
    titleCut: title.scrollHeight > title.clientHeight + 1,
    titleBox: { top: titleRect.top, bottom: titleRect.bottom },
    headerHeight: header.getBoundingClientRect().height,
  };
})()`;

/** Page-side: resolves `true` once the header's status reads `text`, `false` after `ms`. */
function waitForStatus(text: string, ms: number): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      const status = document.querySelector('.app-header [data-testid="live-status"]');
      if (status && status.textContent.includes(${JSON.stringify(text)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

/** What is wrong with the header at a phone's width; empty when nothing is. */
function phoneProblems(kind: keyof typeof TITLES, m: HeaderMeasure): string[] {
  const found: string[] = [];
  if (m.scrollWidth > m.viewport) {
    found.push(`the page is ${m.scrollWidth}px wide in ${m.viewport}px`);
  }
  if (m.status.right > m.viewport + 0.5 || m.status.left < -0.5) {
    found.push(
      `the live status runs from ${Math.round(m.status.left)} to ${Math.round(m.status.right)} in ${m.viewport}px`,
    );
  }
  if (m.statusCut) found.push("the live status is cut");
  if (m.titleCut) found.push("the title is cut");
  if (kind === "short" && m.titleWidth + 0.5 < m.titleNatural) {
    found.push(
      `the title is squeezed to ${Math.round(m.titleWidth)}px of its ${Math.round(m.titleNatural)}px`,
    );
  }
  if (m.titleWidth + 0.5 < m.titleLongestWord) {
    found.push(
      `the title is ${Math.round(m.titleWidth)}px, narrower than its longest word (${Math.round(m.titleLongestWord)}px)`,
    );
  }
  if (m.titleLines > (kind === "short" ? 1 : 2)) {
    found.push(`the title takes ${m.titleLines} lines`);
  }
  return found;
}

/** The phone rules before this check: a status that never shrinks or wraps. */
const EARLIER_RULES = `@media (max-width: 767.98px) {
  .app-header { flex-wrap: nowrap !important; }
  .app-header .app-brand { flex: 0 1 auto !important; min-width: 6ch !important; max-width: none !important; }
  .app-header .app-brand-title { overflow-wrap: anywhere !important; }
  .app-header .app-header-end { flex: 0 1 auto !important; }
  .app-header .live-status { flex-shrink: 0 !important; overflow: visible !important; }
  .app-header .live-status > .badge, .app-header .live-status-text { white-space: nowrap !important; }
}`;

describe.skipIf(chromePath === undefined)(
  `the jobs header on a phone, in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let jobs: BunJobs;
    let api: JobsApi;
    let app: BunHttpAdapter;
    let origin: string;
    let view: Bun.WebView | undefined;
    /** The Chrome profile this suite owns, deleted with the view. */
    let profile: ReturnType<typeof chromeProfile> | undefined;
    const pageConsole: string[] = [];

    beforeAll(async () => {
      // A memory backend sees only its own process's events, and with
      // publishing off and no socket the status is the longest it gets.
      jobs = new BunJobs({
        namespace: `ui-phone-header-e2e-${crypto.randomUUID().slice(0, 8)}`,
        driver: new MemoryDriver(),
        publishEvents: false,
        logger: noopLogger,
      });
      api = createJobsApi({
        jobs,
        basePath: "/jobs-api",
        mode: "jobs",
        authorize: () => true,
        logger: noopLogger,
      });
      app = new BunHttpAdapter();
      app.use(api.basePath, api.router);
      for (const { title, path } of Object.values(TITLES)) {
        const ui = createJobsUi(
          { api, title, basePath: path, dev: true, logger: noopLogger },
          { entry: DEFAULT_ENTRY },
        );
        app.use(ui.basePath, ui.router);
      }
      const server = await app.listen(0);
      origin = `http://127.0.0.1:${server.port}`;
      profile = chromeProfile("phone-header");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          // Keeps headless Chrome off the desktop's display (as in
          // responsive.e2e.test.ts).
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 360,
        height: 740,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
    }, 60_000);

    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await app?.close();
      await api?.close();
      await jobs?.close();
    }, 30_000);

    /** Opens `kind`'s UI at `width`, waits for the long status, and measures the header. */
    async function measure(
      kind: keyof typeof TITLES,
      width: number,
      css?: string,
    ): Promise<HeaderMeasure> {
      // Navigating first: a view resizes only once it shows a page (oven-sh/bun#49900).
      await view!.navigate(`${origin}${TITLES[kind].path}/`);
      await view!.resize(width, 740);
      await view!.navigate(`${origin}${TITLES[kind].path}/`);
      const shown = await view!.evaluate<boolean>(
        waitForStatus("publishing", 15_000),
      );
      if (!shown) {
        throw new Error(
          `${kind} at ${width}px: the long live status never appeared; page console:\n${pageConsole.join("\n")}`,
        );
      }
      if (css !== undefined) {
        // A constructed sheet: the page's CSP refuses an inline <style>.
        const planted = await view!.evaluate<number>(
          `(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync(${JSON.stringify(css)}); document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; return sheet.cssRules.length; })()`,
        );
        expect(planted, "the planted rules").toBeGreaterThan(0);
      }
      const measured = await view!.evaluate<HeaderMeasure>(MEASURE);
      expect(measured.viewport).toBe(width);
      return measured;
    }

    for (const kind of ["short", "long"] as const) {
      for (const width of PHONES) {
        it(`${kind} title at ${width}px: the title keeps its width and the status is whole, on screen`, async () => {
          const m = await measure(kind, width);
          expect(m.statusText).toContain("events: local");
          expect(m.statusText).toContain("publishing: no");
          expect(phoneProblems(kind, m)).toEqual([]);
        }, 30_000);
      }

      for (const width of WIDE) {
        it(`${kind} title at ${width}px: nothing cut or off screen`, async () => {
          const m = await measure(kind, width);
          expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport);
          expect(m.status.right).toBeLessThanOrEqual(m.viewport);
          expect(m.statusCut).toBe(false);
          expect(m.titleCut).toBe(false);
          expect(m.titleLines).toBe(1);
        }, 30_000);
      }
    }

    it("negative control: the earlier rules put the status past the screen's edge, and are caught", async () => {
      for (const width of [320, 360]) {
        const m = await measure("short", width, EARLIER_RULES);
        expect(
          await view!.evaluate<string>(
            `getComputedStyle(document.querySelector('.app-header [data-testid="live-status"]')).flexShrink`,
          ),
          "the planted rules apply",
        ).toBe("0");
        const found = phoneProblems("short", m);
        expect(
          found.some((line) => line.startsWith("the live status runs from")),
          `${width}px: ${found.join("; ")}`,
        ).toBe(true);
        expect(
          found.some((line) => line.startsWith("the page is")),
          `${width}px: ${found.join("; ")}`,
        ).toBe(true);
      }
    }, 60_000);

    it("negative control: a title squeezed below its longest word is caught", async () => {
      const m = await measure(
        "long",
        360,
        ".app-header .app-brand { flex: 0 1 4ch !important; max-width: 4ch !important; min-width: 0 !important; }",
      );
      const found = phoneProblems("long", m);
      expect(
        found.some((line) => line.includes("narrower than its longest word")),
        found.join("; "),
      ).toBe(true);
    }, 30_000);

    it.skipIf(SHOTS_DIR === undefined)(
      "saves a screenshot of the header at each width, light and dark",
      async () => {
        mkdirSync(SHOTS_DIR!, { recursive: true });
        for (const kind of ["short", "long"] as const) {
          for (const width of [...PHONES, ...WIDE]) {
            const m = await measure(kind, width);
            writeFileSync(
              join(SHOTS_DIR!, `header-${kind}-${width}.json`),
              `${JSON.stringify(m, null, 2)}\n`,
            );
            for (const theme of ["light", "dark"]) {
              await view!.evaluate<boolean>(
                `(document.documentElement.setAttribute("data-theme", "${theme}"), true)`,
              );
              const png = await view!.screenshot({ encoding: "buffer" });
              writeFileSync(
                join(SHOTS_DIR!, `header-${kind}-${width}-${theme}.png`),
                png,
              );
            }
          }
        }
      },
      120_000,
    );
  },
);
