/**
 * End-to-end, the kit's frame in headless Chrome (`Bun.WebView`): the side
 * nav at its three sizes, in both UIs with a side nav (jobs and security),
 * and the grid and screen widths. happy-dom has no layout, so only a
 * browser can show these.
 *
 * - 1440 px: the full nav, 200 px, labels shown; no menu button, no toggle.
 * - 1024 and 768 px: an icon rail, 56 px, each label hidden from sight but
 *   still the link's name and its tooltip; the toggle widens it to 200 px
 *   and back.
 * - 375 px: a 56 px header row with a 44 px menu button (and below it a
 *   row of its own for a live status too long to sit beside the title,
 *   such as the jobs UI's on a memory backend); the nav is a drawer, hidden until the button opens it, with the UI's header tools at
 *   its top. Opening moves focus into it; Escape, the backdrop and a link
 *   close it, and Escape gives focus back to the button.
 * - `.grid-12`: spans side by side at 1440 px, dense flow filling a gap;
 *   wide spans fill the row and narrow ones take half below 1024 px; every
 *   cell fills the row below 768 px.
 * - `.screen--narrow` is 720 px wide, `.screen--full` the whole main area.
 * - The page components' styles (layout PR 3): a kit table's column
 *   priorities and card mode, the phone's 44 px controls and 14 px text,
 *   the stat strip's columns, the detail layout and the form grid.
 *
 * One Chrome view, resized between widths. Skips visibly without Chrome
 * (`BUN_CHROME_PATH` overrides the search).
 */
import { existsSync } from "node:fs";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DEFAULT_ENTRY as JOBS_ENTRY } from "../../../lib/jobs/assets";
import { createJobsUi } from "../../../lib/jobs/jobsUi";
import { DEFAULT_ENTRY as SECURITY_ENTRY } from "../../../lib/security/assets";
import { createSecurityUi } from "../../../lib/security/securityUi";
import { chromeProfile } from "../../jobs/e2e/profile";
import { memorySecurityApi } from "../../security/server/helpers";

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

/** A UI with the full shell: its mount path, what shows it is ready, and the header tools its drawer holds on a phone. */
interface FrameUi {
  /** The UI's name in the test titles. */
  name: string;
  /** The mount path. */
  path: string;
  /** A selector present once the first screen rendered. */
  ready: string;
  /** Selectors of the header tools that move into the drawer on a phone. */
  tools: readonly string[];
}

const UIS: readonly FrameUi[] = [
  {
    name: "jobsUi()",
    path: "/jobs",
    ready: '[data-testid="app-ready"] .screen',
    tools: [".app-chips", ".theme-toggle"],
  },
  {
    name: "securityUi()",
    path: "/sec",
    ready: '[data-testid="app-ready"] .screen[data-testid="analytics"]',
    tools: ['[data-testid="scope-picker"]', ".theme-toggle"],
  },
];

/** What {@link FRAME} returns. */
interface Frame {
  /** The nav's box width, and whether it can be seen. */
  nav: { width: number; left: number; visible: boolean };
  /** The first nav label's rendered width (1 or less when visually hidden). */
  labelWidth: number;
  /** The first nav link's text and title. */
  link: { text: string; title: string | null };
  /** The menu button's box, or null when it is not displayed. */
  menu: { width: number; height: number; expanded: string | null } | null;
  /** Whether the rail's toggle is displayed. */
  expand: boolean;
  /** The header's height. */
  header: number;
  /** The live status's top and bottom, from the header's top. */
  status: { top: number; bottom: number };
  /** Whether the backdrop is there. */
  backdrop: boolean;
  /** Whether focus is inside the nav, or on the menu button. */
  focus: "nav" | "menu" | "other";
}

/** Page-side: the frame's state, {@link Frame}. */
const FRAME = `(() => {
  const nav = document.querySelector(".app-nav");
  const navBox = nav.getBoundingClientRect();
  const label = nav.querySelector(".app-nav-label");
  const link = nav.querySelector(".app-nav-link");
  const menu = document.querySelector(".app-menu-button");
  const menuShown = menu && getComputedStyle(menu).display !== "none";
  const menuBox = menuShown ? menu.getBoundingClientRect() : null;
  const expand = nav.querySelector(".app-nav-expand");
  const active = document.activeElement;
  return {
    nav: { width: Math.round(navBox.width), left: Math.round(navBox.left), visible: getComputedStyle(nav).visibility === "visible" },
    labelWidth: Math.round(label.getBoundingClientRect().width),
    link: { text: link.textContent, title: link.getAttribute("title") },
    menu: menuBox && { width: Math.round(menuBox.width), height: Math.round(menuBox.height), expanded: menu.getAttribute("aria-expanded") },
    expand: getComputedStyle(expand).display !== "none",
    header: Math.round(document.querySelector(".app-header").getBoundingClientRect().height),
    status: (() => {
      const top = document.querySelector(".app-header").getBoundingClientRect().top;
      const box = document.querySelector('.app-header [data-testid="live-status"]').getBoundingClientRect();
      return { top: Math.round(box.top - top), bottom: Math.round(box.bottom - top) };
    })(),
    backdrop: document.querySelector(".app-nav-backdrop") !== null,
    focus: nav.contains(active) ? "nav" : active === menu ? "menu" : "other",
  };
})()`;

/** Page-side: whether each selector matches inside the nav, and inside the header. */
function toolsAt(selectors: readonly string[]): string {
  return `(${JSON.stringify(selectors)}).map((selector) => ({
    nav: document.querySelector(".app-nav").querySelector(selector) !== null,
    header: document.querySelector(".app-header").querySelector(selector) !== null,
  }))`;
}

/** Page-side: a `.grid-12` of the given span classes put in the screen; each cell's box, then removed. */
function gridOf(spans: readonly string[]): string {
  return `(() => {
    const screen = document.querySelector(".screen");
    const grid = document.createElement("div");
    grid.className = "grid-12";
    for (const span of ${JSON.stringify(spans)}) {
      const cell = document.createElement("div");
      if (span !== "") cell.className = span;
      cell.textContent = span || "cell";
      grid.append(cell);
    }
    screen.append(grid);
    const width = grid.getBoundingClientRect().width;
    const cells = [...grid.children].map((cell) => {
      const r = cell.getBoundingClientRect();
      return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width) };
    });
    grid.remove();
    return { width: Math.round(width), cells };
  })()`;
}

/** Page-side: the screen's width with a modifier class, and the main area's content width. */
function screenWith(modifier: string): string {
  return `(() => {
    const screen = document.querySelector(".screen");
    screen.classList.add(${JSON.stringify(modifier)});
    const width = Math.round(screen.getBoundingClientRect().width);
    screen.classList.remove(${JSON.stringify(modifier)});
    const main = document.querySelector(".app-main");
    const style = getComputedStyle(main);
    const area = Math.round(main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    return { width, area };
  })()`;
}

/** Page-side: resolves `true` once `selector` exists, `false` after `ms`. */
function waitForSelector(selector: string, ms: number): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      if (document.querySelector(${JSON.stringify(selector)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

/**
 * Page-side: puts `html` in the screen, runs `measure` (a function body
 * over `root`, the inserted element) and removes it again.
 */
function inScreen(html: string, measure: string): string {
  return `(() => {
    const root = document.createElement("div");
    root.innerHTML = ${JSON.stringify(html)};
    document.querySelector(".screen").append(root);
    try {
      return (() => { ${measure} })();
    } finally {
      root.remove();
    }
  })()`;
}

/** A kit table as the Table component draws it: cards on, labels and priorities copied. */
const KIT_TABLE = `<div class="table-wrap" data-cards role="region" aria-label="Pets" tabindex="0">
  <table class="table"><caption class="visually-hidden">Pets</caption>
    <thead><tr><th>Name</th><th data-priority="2">Kind</th><th data-priority="3">Age</th><th>Owner</th></tr></thead>
    <tbody>
      <tr><td data-label="Name">rex</td><td data-label="Kind" data-priority="2">dog</td><td data-label="Age" data-priority="3">3</td><td data-label="Owner">a-very-long-owner-name-that-would-not-fit</td></tr>
      <tr><td data-label="Name">tom</td><td data-label="Kind" data-priority="2">cat</td><td data-label="Age" data-priority="3">5</td><td data-label="Owner">b</td></tr>
    </tbody>
  </table>
</div>`;

/** Page-side: which of the kit table's columns show, whether it is in cards, and whether it fits. */
const TABLE_STATE = `
  const wrap = root.querySelector(".table-wrap");
  const table = root.querySelector("table");
  const row = table.querySelector("tbody tr");
  const shown = [...row.cells].filter((cell) => getComputedStyle(cell).display !== "none").map((cell) => cell.dataset.label);
  return {
    shown,
    cards: getComputedStyle(row).display !== "table-row",
    label: getComputedStyle(row.cells[3], "::before").content,
    fits: table.scrollWidth <= wrap.clientWidth + 1,
  };
`;

/** Page-side: the smallest control height and text size among the kit's controls and small text. */
const PHONE_SIZES = `
  const heights = [...root.querySelectorAll("button, select, input:not([type=checkbox]), .checkbox > label")].map((el) => Math.round(el.getBoundingClientRect().height));
  const widths = [...root.querySelectorAll("button")].map((el) => Math.round(el.getBoundingClientRect().width));
  const sizes = [...root.querySelectorAll(".badge, .field-hint, code, .btn-sm")].map((el) => parseFloat(getComputedStyle(el).fontSize));
  return { minHeight: Math.min(...heights), minWidth: Math.min(...widths), minText: Math.min(...sizes) };
`;

/** The controls and small text {@link PHONE_SIZES} measures. */
const CONTROLS = `<button class="btn btn-sm" type="button">x</button>
<select class="input"><option>a</option></select>
<input class="input" aria-label="name" placeholder="e.g. x">
<div class="checkbox"><input id="kit-cb" type="checkbox"><label for="kit-cb">On</label></div>
<span class="badge">Live</span><p class="field-hint">hint</p><code>abc</code>`;

/** Page-side: the stat strip's columns, as the number of items on its first row. */
const STAT_COLUMNS = `
  const items = [...root.querySelectorAll(".stat-strip-item")];
  const top = items[0].getBoundingClientRect().top;
  return items.filter((item) => Math.abs(item.getBoundingClientRect().top - top) < 2).length;
`;

/** A six-figure stat strip, as StatStrip draws it. */
const STAT_STRIP = `<dl class="stat-strip" data-count="6">${Array.from(
  { length: 6 },
  (_, index) =>
    `<div class="stat-strip-item"><dt class="stat-strip-label">Figure ${index}</dt><dd class="stat-strip-value">${index}</dd></div>`,
).join("")}</dl>`;

/** A detail layout with a side, and a form grid with a wide field. */
const DETAIL_AND_FORM = `<div class="detail-layout" data-side><aside class="detail-layout-side">side</aside><div class="detail-layout-main">main</div></div>
<div class="form-grid"><div class="field">a</div><div class="field">b</div><div class="field form-grid-wide">wide</div></div>`;

/** Page-side: the detail layout's columns and the form grid's. */
const DETAIL_STATE = `
  const side = root.querySelector(".detail-layout-side").getBoundingClientRect();
  const main = root.querySelector(".detail-layout-main").getBoundingClientRect();
  const [a, b, wide] = [...root.querySelectorAll(".form-grid > *")].map((el) => el.getBoundingClientRect());
  return {
    sideBeside: Math.abs(side.top - main.top) < 2 && side.left > main.left,
    sideRatio: Math.round((main.width / side.width) * 10) / 10,
    formPair: Math.abs(a.top - b.top) < 2,
    wideFull: Math.round(wide.width) >= Math.round(b.right - a.left) - 1,
  };
`;

/**
 * Page-side: waits two frames, so the click's render has started its
 * transitions, then for every finite animation to end (the drawer's 160 ms
 * slide). A fixed 220 ms could end mid-slide on a loaded machine; an endless
 * animation (a spinner) is not waited for.
 */
const SETTLE = `(async () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  await frame();
  await frame();
  const finite = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
  return true;
})()`;

describe.skipIf(chromePath === undefined)(
  `the kit's frame in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let jobs: BunJobs;
    let api: ReturnType<typeof createJobsApi>;
    let securityApi: Awaited<ReturnType<typeof memorySecurityApi>>;
    let app: BunHttpAdapter;
    let origin: string;
    let view: Bun.WebView | undefined;
    /** The Chrome profile this suite owns, deleted with the view. */
    let profile: ReturnType<typeof chromeProfile> | undefined;
    const pageConsole: string[] = [];

    beforeAll(async () => {
      jobs = new BunJobs({
        namespace: `ui-frame-e2e-${crypto.randomUUID().slice(0, 8)}`,
        driver: new MemoryDriver(),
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
      const jobsUi = createJobsUi(
        { api, basePath: "/jobs", dev: true, logger: noopLogger },
        { entry: JOBS_ENTRY },
      );
      app.use(jobsUi.basePath, jobsUi.router);
      securityApi = await memorySecurityApi({ basePath: "/sec-api" });
      app.use(securityApi.basePath, securityApi.router);
      const securityUi = createSecurityUi(
        { api: securityApi, basePath: "/sec", dev: true, logger: noopLogger },
        { entry: SECURITY_ENTRY },
      );
      app.use(securityUi.basePath, securityUi.router);
      const server = await app.listen(0);
      origin = `http://127.0.0.1:${server.port}`;
      // Build each bundle before the browser asks.
      for (const ui of UIS) {
        expect((await fetch(`${origin}${ui.path}`)).status).toBe(200);
      }

      profile = chromeProfile("frame");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          // Keeps headless Chrome off the desktop's display, as the other
          // suites do.
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 1440,
        height: 900,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
    }, 120_000);

    // Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await app?.close();
      await api?.close();
      await jobs?.close();
      securityApi?.live.close();
      securityApi?.close();
    }, 30_000);

    /** Opens a UI at a width (navigating first: oven-sh/bun#49900) and waits for its screen. */
    async function open(ui: FrameUi, width: number): Promise<void> {
      await view!.navigate(`${origin}${ui.path}`);
      await view!.resize(width, 900);
      await view!.navigate(`${origin}${ui.path}`);
      const shown = await view!.evaluate<boolean>(
        waitForSelector(ui.ready, 20_000),
      );
      if (!shown) {
        throw new Error(
          `${ui.path}: ${ui.ready} never appeared; page console:\n${pageConsole.join("\n")}`,
        );
      }
      await view!.evaluate(SETTLE);
    }

    /** The frame now. */
    async function frame(): Promise<Frame> {
      return view!.evaluate<Frame>(FRAME);
    }

    /** Clicks the first element matching `selector` and lets the frame settle. */
    async function click(selector: string): Promise<void> {
      await view!.evaluate(
        `document.querySelector(${JSON.stringify(selector)}).click()`,
      );
      await view!.evaluate(SETTLE);
    }

    for (const ui of UIS) {
      describe(`${ui.name}: the side nav`, () => {
        it("at 1440 px: the full nav, labels shown, no menu button or toggle", async () => {
          await open(ui, 1440);
          const now = await frame();
          expect(now.nav.width).toBe(200);
          expect(now.nav.visible).toBe(true);
          expect(now.labelWidth).toBeGreaterThan(20);
          expect(now.menu).toBeNull();
          expect(now.expand).toBe(false);
        }, 60_000);

        for (const width of [1024, 768]) {
          it(`at ${width} px: an icon rail whose labels stay the links' names and tooltips; the toggle widens it and back`, async () => {
            await open(ui, width);
            const rail = await frame();
            expect(rail.nav.width).toBe(56);
            expect(rail.labelWidth).toBeLessThanOrEqual(1);
            expect(rail.link.text.length).toBeGreaterThan(0);
            expect(rail.link.title).toBe(rail.link.text);
            expect(rail.menu).toBeNull();
            expect(rail.expand).toBe(true);

            await click(".app-nav-expand");
            const wide = await frame();
            expect(wide.nav.width).toBe(200);
            expect(wide.labelWidth).toBeGreaterThan(20);

            await click(".app-nav-expand");
            expect((await frame()).nav.width).toBe(56);
          }, 60_000);
        }

        it("at 375 px: a 56 px header row (the live status on it, or on its own row below), a 44 px menu button, the nav a drawer holding the header tools", async () => {
          await open(ui, 375);
          const closed = await frame();
          // The first row ends at 48 px: 4 px of padding and the 44 px
          // controls.
          if (closed.status.top < 48) {
            // The status fits beside the title: one 56 px row.
            expect(closed.header).toBe(56);
          } else {
            // Too long to sit beside the title whole: a row of its own
            // under the first, then the header's 4 px padding and 1 px
            // border (each box rounded on its own).
            expect(closed.status.top).toBeGreaterThanOrEqual(48);
            expect(closed.header - closed.status.bottom).toBeGreaterThanOrEqual(
              4,
            );
            expect(closed.header - closed.status.bottom).toBeLessThanOrEqual(6);
          }
          expect(closed.menu).toEqual({
            width: 44,
            height: 44,
            expanded: "false",
          });
          expect(closed.nav.visible).toBe(false);
          expect(closed.backdrop).toBe(false);
          expect(closed.expand).toBe(false);
          // The header tools are in the drawer, not the header.
          for (const place of await view!.evaluate<
            { nav: boolean; header: boolean }[]
          >(toolsAt(ui.tools))) {
            expect(place).toEqual({ nav: true, header: false });
          }

          await click(".app-menu-button");
          const open1 = await frame();
          expect(open1.menu?.expanded).toBe("true");
          expect(open1.nav.visible).toBe(true);
          expect(open1.nav.left).toBe(0);
          expect(open1.backdrop).toBe(true);
          expect(open1.focus).toBe("nav");

          await view!.press("Escape");
          await view!.evaluate(SETTLE);
          const escaped = await frame();
          expect(escaped.nav.visible).toBe(false);
          expect(escaped.menu?.expanded).toBe("false");
          expect(escaped.focus).toBe("menu");

          await click(".app-menu-button");
          await click(".app-nav-backdrop");
          expect((await frame()).nav.visible).toBe(false);

          await click(".app-menu-button");
          await click(".app-nav li:nth-child(2) .app-nav-link");
          const followed = await frame();
          expect(followed.nav.visible).toBe(false);
          expect(followed.backdrop).toBe(false);
        }, 60_000);

        it("negative control: at 1440 px the header tools are in the header, not the nav", async () => {
          await open(ui, 1440);
          for (const place of await view!.evaluate<
            { nav: boolean; header: boolean }[]
          >(toolsAt(ui.tools))) {
            expect(place).toEqual({ nav: false, header: true });
          }
        }, 60_000);
      });
    }

    describe(".grid-12 and the screen widths (jobsUi())", () => {
      const [ui] = UIS as readonly [FrameUi];

      it("at 1440 px: spans side by side, dense flow filling a gap", async () => {
        await open(ui, 1440);
        const { width, cells } = await view!.evaluate<{
          width: number;
          cells: { top: number; left: number; width: number }[];
        }>(
          gridOf(["span-3", "span-3", "span-6", "span-8", "span-6", "span-4"]),
        );
        const [a, b, c, wide, half, narrow] = cells as [
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
        ];
        // Row 1: 3 + 3 + 6.
        expect(b.top).toBe(a.top);
        expect(c.top).toBe(a.top);
        expect(c.left + c.width).toBeLessThanOrEqual(a.left + width + 1);
        // Row 2: the 8; the 6 does not fit beside it, so the later 4 fills the gap (dense).
        expect(narrow.top).toBe(wide.top);
        expect(half.top).toBeGreaterThan(wide.top);
        // Widths follow the spans: 16 px gaps.
        const column = (width - 11 * 16) / 12;
        expect(Math.abs(a.width - (3 * column + 2 * 16))).toBeLessThanOrEqual(
          1,
        );
        expect(
          Math.abs(wide.width - (8 * column + 7 * 16)),
        ).toBeLessThanOrEqual(1);
      }, 60_000);

      it("at 900 px: wide spans fill the row, narrow ones take half", async () => {
        await open(ui, 900);
        const { width, cells } = await view!.evaluate<{
          width: number;
          cells: { top: number; width: number }[];
        }>(gridOf(["span-6", "span-9", "span-3", "span-4", ""]));
        const [six, nine, three, four, plain] = cells as [
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
          (typeof cells)[number],
        ];
        expect(six.width).toBe(width);
        expect(nine.width).toBe(width);
        expect(plain.width).toBe(width);
        expect(Math.abs(three.width - (width - 16) / 2)).toBeLessThanOrEqual(1);
        expect(four.top).toBe(three.top);
      }, 60_000);

      it("at 375 px: every cell fills the row", async () => {
        await open(ui, 375);
        const { width, cells } = await view!.evaluate<{
          width: number;
          cells: { width: number }[];
        }>(gridOf(["span-3", "span-4", "span-6", "span-8"]));
        for (const cell of cells) expect(cell.width).toBe(width);
      }, 60_000);

      it(".screen--narrow is 720 px wide and .screen--full the whole main area", async () => {
        await open(ui, 2560);
        const narrow = await view!.evaluate<{ width: number; area: number }>(
          screenWith("screen--narrow"),
        );
        expect(narrow.width).toBe(720);
        const full = await view!.evaluate<{ width: number; area: number }>(
          screenWith("screen--full"),
        );
        expect(full.width).toBe(full.area);
        // Control: the plain screen is the 1400 px cap.
        const plain = await view!.evaluate<{ width: number; area: number }>(
          screenWith("screen"),
        );
        expect(plain.width).toBe(1400);
      }, 60_000);
    });

    describe("the kit's page components (jobsUi())", () => {
      const [ui] = UIS as readonly [FrameUi];

      it("a table shows every column at 1440 px, hides priority 3 below 1280 and 2 below 1024, and is cards below 720", async () => {
        const at = async (width: number) => {
          await open(ui, width);
          return view!.evaluate<{
            shown: string[];
            cards: boolean;
            label: string;
            fits: boolean;
          }>(inScreen(KIT_TABLE, TABLE_STATE));
        };
        const wide = await at(1440);
        expect(wide.shown).toEqual(["Name", "Kind", "Age", "Owner"]);
        expect(wide.cards).toBe(false);
        expect((await at(1024)).shown).toEqual(["Name", "Kind", "Owner"]);
        expect((await at(800)).shown).toEqual(["Name", "Owner"]);
        const phone = await at(375);
        expect(phone.cards).toBe(true);
        expect(phone.shown).toEqual(["Name", "Owner"]);
        // The cell's label is drawn before its value.
        expect(phone.label).toBe('"Owner"');
        expect(phone.fits).toBe(true);
      }, 60_000);

      it("on a phone, controls are 44 px and no small text is under 14 px (control: not at 1440 px)", async () => {
        await open(ui, 375);
        const phone = await view!.evaluate<{
          minHeight: number;
          minWidth: number;
          minText: number;
        }>(inScreen(CONTROLS, PHONE_SIZES));
        expect(phone.minHeight).toBeGreaterThanOrEqual(44);
        expect(phone.minWidth).toBeGreaterThanOrEqual(44);
        expect(phone.minText).toBeGreaterThanOrEqual(14);
        await open(ui, 1440);
        const desk = await view!.evaluate<{
          minHeight: number;
          minText: number;
        }>(inScreen(CONTROLS, PHONE_SIZES));
        expect(desk.minHeight).toBeLessThan(44);
        expect(desk.minText).toBeLessThan(14);
      }, 60_000);

      it("a stat strip is six across at 1440 px, three at 768 px, two at 375 px", async () => {
        for (const [width, columns] of [
          [1440, 6],
          [768, 3],
          [375, 2],
        ] as const) {
          await open(ui, width);
          expect(
            await view!.evaluate<number>(inScreen(STAT_STRIP, STAT_COLUMNS)),
          ).toBe(columns);
        }
      }, 60_000);

      it("a detail layout is 8/4 and a form grid two columns at 1440 px; one column each at 768 px", async () => {
        await open(ui, 1440);
        const wide = await view!.evaluate<{
          sideBeside: boolean;
          sideRatio: number;
          formPair: boolean;
          wideFull: boolean;
        }>(inScreen(DETAIL_AND_FORM, DETAIL_STATE));
        expect(wide.sideBeside).toBe(true);
        expect(wide.sideRatio).toBeGreaterThanOrEqual(1.9);
        expect(wide.sideRatio).toBeLessThanOrEqual(2.1);
        expect(wide.formPair).toBe(true);
        expect(wide.wideFull).toBe(true);
        await open(ui, 768);
        const narrow = await view!.evaluate<{
          sideBeside: boolean;
          formPair: boolean;
        }>(inScreen(DETAIL_AND_FORM, DETAIL_STATE));
        expect(narrow.sideBeside).toBe(false);
        expect(narrow.formPair).toBe(false);
      }, 60_000);
    });
  },
);
