/**
 * PR-U4's screens in Chrome, over the REAL app and a real
 * `createSecurityApi()`:
 *
 * - **The policy editor** reads the policy's JSON Schema from the API's
 *   OpenAPI document (its `SecurityPolicy` component) and a service's
 *   effective policy: a limit global locked shows "Locked by Global" with
 *   no override, and a generated form's field shows its origin.
 * - **Layout, measured**: at a desktop width (1440 px), no analytics
 *   panel's table runs past its panel. The
 * Top offenders panel is the case that broke: a long address, its score,
 * "Banned" and its links clipped the Ban column at the panel's edge
 * ("Banne"). A table either fits its panel or scrolls inside its own
 * region; it never spills over the panel's edge, where the card clips it.
 * - **The kit's frame, measured** (the layout audit's PR 1): a tab strip
 *   never scrolls vertically (a 1px overflow showed scroll arrows on every
 *   strip); a list entry's long reason wraps inside its cell instead of
 *   running under the row's Remove button; a detail page's facts are a
 *   label/value grid, not the browser's indented `dl`; the audit chain's
 *   card has a padded body. Each with a negative control that puts the old
 *   style back and must be caught.
 * Over the REAL app and a real `createSecurityApi()`, in headless Chrome
 * through `Bun.WebView`.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH` overrides the
 * search).
 */
import type { SecurityApi } from "@kingsleyweb/bun-security/control";
import { existsSync } from "node:fs";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DEFAULT_ENTRY } from "../../../lib/security/assets";
import { createSecurityUi } from "../../../lib/security/securityUi";
import { chromeProfile } from "../../jobs/e2e/profile";
import { memorySecurityApi } from "../server/helpers";

/** Where Chrome may be, in search order. */
const CHROME_CANDIDATES = [
  process.env.BUN_CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((path): path is string => typeof path === "string" && path !== "");

/** The first Chrome that exists, if any. */
const chromePath = CHROME_CANDIDATES.find((path) => existsSync(path));

/** The desktop width measured. */
/** What the traffic chart's test measures (layout PR 7). */
interface ChartBox {
  /** The widest column, px. */
  widest: number;
  /** How many columns are drawn. */
  columns: number;
  /** An axis label's rendered height scale: its font size as drawn, px. */
  fontPx: number;
  /** Pairs of time labels whose boxes overlap. */
  overlaps: number;
  /** Labels and columns that reach past the chart's box. */
  outside: number;
  /** The value axis's labels. */
  ticks: number;
  /** The time axis's labels. */
  times: number;
}

/** Measures the traffic chart (see {@link ChartBox}). */
const MEASURE_TRAFFIC = `(() => {
  const chart = document.querySelector('[data-testid="traffic-chart"]');
  const svg = chart.querySelector("svg");
  const frame = chart.querySelector(".chart-body").getBoundingClientRect();
  const columns = [...svg.querySelectorAll(".chart-column")].filter((c) => c.childElementCount > 0);
  const widest = Math.max(0, ...columns.map((c) => c.getBoundingClientRect().width));
  const ticks = [...svg.querySelectorAll(".chart-tick")];
  const values = ticks.filter((t) => t.getAttribute("text-anchor") === "end" && t.getAttribute("dominant-baseline") === "middle");
  const times = ticks.filter((t) => !values.includes(t));
  // A label's drawn size against its font size: its box height scaled by
  // the svg's own scale, rounded (11px text in an unscaled svg reads 11).
  const m = svg.getScreenCTM();
  const fontPx = Math.round(parseFloat(getComputedStyle(values[0]).fontSize) * Math.sqrt(Math.abs(m.a * m.d)));
  const boxes = times.map((t) => t.getBoundingClientRect());
  let overlaps = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++)
      if (boxes[i].left < boxes[j].right && boxes[j].left < boxes[i].right) overlaps++;
  const outside = [...ticks, ...columns].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.left < frame.left - 1 || r.right > frame.right + 1;
  }).length;
  return { widest: Math.round(widest * 10) / 10, columns: columns.length, fontPx, overlaps, outside, ticks: values.length, times: times.length };
})()`;

/** What the policy editor's layout test measures (layout PR 5d). */
interface PolicyEditorBox {
  /** The section nav is a column left of the section, their tops level. */
  navBeside: boolean;
  /** The threshold number input's width, px. */
  number: number;
  /** The origin chip is on the label's line. */
  chipOnLabelRow: boolean;
  /** The action bar is `position: sticky`. */
  barSticky: boolean;
  /** The action bar's foot is inside the window. */
  barInView: boolean;
}

/** What the rule test's layout test measures (layout PR 5d). */
interface RuleTestBox {
  /** Method and Path share a row. */
  pair: boolean;
  /** The method input's width, px. */
  method: number;
  /** Test is inside the window. */
  runInView: boolean;
  /** The page is taller than the window. */
  longer: boolean;
}

const WIDTH = 1440;

/** The longest subject the panel shows: a full IPv6 address. */
const LONG_IP = "2001:db8:ffff:ffff:ffff:ffff:ffff:ff01";

/** A list entry's reason long enough to wrap at a desktop width. */
const LONG_REASON =
  "an old scraper range that also covers a search crawler's addresses, kept while the crawler conflict is looked into";

/** Page-side: every tab strip's vertical overflow, px (0 when none). */
const TAB_OVERFLOW = `[...document.querySelectorAll(".tabs-list")].map((list) => list.scrollHeight - list.clientHeight)`;

/** Page-side: how far each list entry's reason runs past its own cell, px (0 when it wraps inside). */
const REASON_SPILL = `[...document.querySelectorAll("td.lists-reason")].map((cell) => {
  const range = document.createRange();
  range.selectNodeContents(cell);
  return Math.max(0, Math.round(range.getBoundingClientRect().right - cell.getBoundingClientRect().right));
})`;

/** Page-side: each fact of the list `selector` names: whether its label and value share a row, and the value's margin. */
function factsOf(selector: string): string {
  return `[...document.querySelectorAll(${JSON.stringify(`${selector} > dt`)})].map((dt) => {
    const dd = dt.nextElementSibling;
    const a = dt.getBoundingClientRect();
    const b = dd.getBoundingClientRect();
    return { sameRow: Math.abs(a.top - b.top) < 4, ddIndent: Math.round(b.left - a.left), ddMargin: parseFloat(getComputedStyle(dd).marginLeft) };
  })`;
}

/** One table's measurement. */
interface TableBox {
  /** The panel's test id. */
  panel: string;
  /** How far the table's scroll region runs past the panel's content box, px (0 when inside). */
  spill: number;
  /** Whether the region scrolls (its content is wider than it). */
  scrolls: boolean;
  /** The last header's text, as shown. */
  lastHeader: string;
  /** How far the last header runs past what the region shows, px, when the region does not scroll. */
  clipped: number;
}

/** Page-side: every analytics panel's table, measured. */
const MEASURE_TABLES = `(() => {
  const out = [];
  for (const panel of document.querySelectorAll('[data-testid^="panel-"]')) {
    const table = panel.querySelector("table");
    if (!table) continue;
    const region = table.closest(".table-wrap") ?? table;
    const box = panel.getBoundingClientRect();
    const style = getComputedStyle(panel);
    const right = box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    const r = region.getBoundingClientRect();
    const scrolls = region.scrollWidth > region.clientWidth + 1 && getComputedStyle(region).overflowX !== "visible";
    const headers = table.querySelectorAll("thead th");
    const last = headers[headers.length - 1];
    const lastBox = last ? last.getBoundingClientRect() : r;
    out.push({
      panel: panel.getAttribute("data-testid"),
      spill: Math.max(0, Math.round(r.right - right)),
      scrolls,
      lastHeader: last ? last.textContent : "",
      clipped: scrolls ? 0 : Math.max(0, Math.round(lastBox.right - Math.min(r.right, right))),
    });
  }
  return out;
})()`;

/** Page-side: resolves `true` once `selector` exists (with `text`, when given), `false` after `ms`. */
function waitForSelector(selector: string, ms: number, text?: string): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (element && (${JSON.stringify(text ?? "")} === "" || element.textContent.includes(${JSON.stringify(text ?? "")}))) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

describe.skipIf(chromePath === undefined)(
  `security UI layout in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let app: BunHttpAdapter;
    let api: SecurityApi;
    let origin: string;
    let view: Bun.WebView | undefined;
    let profile: ReturnType<typeof chromeProfile> | undefined;
    /** The seeded ban's id. */
    let banId = "";
    const pageConsole: string[] = [];

    /** Waits for `selector`, or fails with the page's console. */
    async function waitFor(selector: string, text?: string): Promise<void> {
      if (
        !(await view!.evaluate<boolean>(
          waitForSelector(selector, 20_000, text),
        ))
      ) {
        throw new Error(
          `${selector} never appeared; page console:\n${pageConsole.join("\n")}`,
        );
      }
    }

    beforeAll(async () => {
      // Alerts on, for their tab strip (the one left in the UI since the
      // policy editor's layers became a section nav, PR 5d).
      api = await memorySecurityApi({ basePath: "/sec-api", alerts: {} });
      app = new BunHttpAdapter();
      app.use(api.basePath, api.router);
      const ui = createSecurityUi(
        {
          api,
          basePath: "/security",
          title: "Security layout",
          dev: true,
          logger: noopLogger,
        },
        { entry: DEFAULT_ENTRY },
      );
      app.use(ui.basePath, ui.router);
      const server = await app.listen(0);
      origin = `http://127.0.0.1:${server.port}`;
      const post = (path: string, body: unknown) =>
        fetch(`${origin}${api.basePath}${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-bun-security-csrf": "1",
          },
          body: JSON.stringify(body),
        });
      await post("/services", { id: "web", name: "Web" });
      // The widest Top offenders row: a full IPv6 address, refused,
      // scored and banned.
      const minute = Math.floor(Date.now() / 60_000) * 60_000;
      await api.plane.store.addCounters!([
        {
          service: "web",
          at: minute,
          metric: "requests",
          dims: { action: "block" },
          value: 1_234_567,
        },
        {
          service: "web",
          at: minute,
          metric: "top.refused",
          dims: { kind: "ip", subject: LONG_IP },
          value: 1_234_567,
        },
      ]);
      const banned = await post("/bans", {
        scope: "global",
        ip: LONG_IP,
        reason: "layout e2e",
        duration: "1h",
      });
      // A global policy with a locked limit and a trust-check threshold, published.
      await fetch(`${origin}${api.basePath}/policies/global/draft`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-bun-security-csrf": "1",
        },
        body: JSON.stringify({
          policy: {
            limits: [
              { id: "scanners", limit: 100, window: "1m", locked: true },
            ],
            trustCheck: { threshold: 0.7 },
            lists: [
              { ip: "198.51.100.0/24", action: "block", reason: LONG_REASON },
            ],
          },
          revision: null,
        }),
      });
      const published = await post("/policies/global/publish", {
        expectedHead: null,
        confirm: "global",
      });
      if (published.status !== 200)
        throw new Error(
          `the publish was refused: ${published.status} ${await published.text()}`,
        );
      if (banned.status !== 201)
        throw new Error(
          `the ban was refused: ${banned.status} ${await banned.text()}`,
        );
      const ban = (await banned.json()) as {
        id?: string;
        ban?: { id: string };
      };
      banId = ban.ban?.id ?? ban.id ?? "";
      if (banId === "") throw new Error("the ban answered no id");
      profile = chromeProfile("security-layout");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: WIDTH,
        height: 900,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
      // A Chrome view that has not navigated cannot be resized yet
      // (oven-sh/bun#49900, docs/bun-bugs/webview-resize-before-navigate.md):
      // under --randomize a test that resizes first can run first.
      await view.navigate(`${origin}/security`);
    }, 120_000);

    afterAll(async () => {
      view?.close();
      api?.live.close();
      await profile?.remove();
      await app?.close();
      api?.close();
    }, 30_000);

    it(`no analytics panel's table runs past its panel at ${WIDTH}px; Top offenders' Ban column shows whole`, async () => {
      await view!.navigate(`${origin}/security`);
      await waitFor('[data-testid="panel-offenders"] table', "Banned");
      const tables = await view!.evaluate<TableBox[]>(MEASURE_TABLES);
      const offenders = tables.find((t) => t.panel === "panel-offenders");
      expect(offenders).toBeDefined();
      // Every table stays inside its panel: it fits, or scrolls in its region.
      expect(tables.filter((t) => t.spill > 0 || t.clipped > 0)).toEqual([]);
      // Top offenders fits whole at a desktop width: its Ban column is not
      // hidden behind a scroll (overlay scrollbars hide that it scrolls).
      expect(offenders).toMatchObject({ scrolls: false, clipped: 0, spill: 0 });
      // From 1600px it sits beside the activity feed (8 of 12 columns), and
      // still fits whole there.
      await view!.resize(1920, 900);
      await view!.navigate(`${origin}/security`);
      await waitFor('[data-testid="panel-offenders"] table', "Banned");
      const wide = await view!.evaluate<TableBox[]>(MEASURE_TABLES);
      expect(wide.filter((t) => t.spill > 0 || t.clipped > 0)).toEqual([]);
      expect(wide.find((t) => t.panel === "panel-offenders")).toMatchObject({
        scrolls: false,
        clipped: 0,
        spill: 0,
      });
      const beside = await view!.evaluate<boolean>(
        `(() => { const a = document.querySelector('[data-testid="panel-offenders"]').getBoundingClientRect(); const b = document.querySelector('[data-testid="panel-feed"]').getBoundingClientRect(); return Math.abs(a.top - b.top) < 2 && b.left > a.right; })()`,
      );
      expect(beside).toBe(true);
      await view!.resize(WIDTH, 900);
    }, 60_000);

    for (const width of [375, WIDTH] as const) {
      it(`the traffic chart at ${width}px: columns at most 24px wide, unstretched 11px axis text, time labels apart, nothing past its box; negative controls`, async () => {
        await view!.resize(width, 900);
        await view!.navigate(`${origin}/security`);
        await waitFor('[data-testid="traffic-chart"] .chart-column path');
        const box = await view!.evaluate<ChartBox>(MEASURE_TRAFFIC);
        expect(box).toEqual({
          widest: expect.any(Number),
          columns: expect.any(Number),
          fontPx: 11,
          overlaps: 0,
          outside: 0,
          ticks: expect.any(Number),
          times: expect.any(Number),
        });
        expect(box.columns).toBeGreaterThan(0);
        expect(box.widest).toBeGreaterThan(0);
        expect(box.widest).toBeLessThanOrEqual(24);
        expect(box.ticks).toBeGreaterThanOrEqual(2);
        expect(box.times).toBeGreaterThanOrEqual(2);
        // The old way, a viewBox stretched to the box: the text is scaled.
        await view!.evaluate(`(() => {
          const svg = document.querySelector('[data-testid="traffic-chart"] svg');
          svg.setAttribute("viewBox", "0 0 " + svg.width.baseVal.value / 2 + " " + svg.height.baseVal.value);
          svg.setAttribute("preserveAspectRatio", "none");
        })()`);
        expect(
          (await view!.evaluate<ChartBox>(MEASURE_TRAFFIC)).fontPx,
        ).not.toBe(11);
        // Time labels set on one another are caught.
        await view!.navigate(`${origin}/security`);
        await waitFor('[data-testid="traffic-chart"] .chart-column path');
        await view!.evaluate(`(() => {
          const times = [...document.querySelectorAll('[data-testid="traffic-chart"] .chart-tick')].filter((t) => t.getAttribute("text-anchor") !== "end");
          for (const t of times) t.setAttribute("x", times[0].getAttribute("x"));
        })()`);
        expect(
          (await view!.evaluate<ChartBox>(MEASURE_TRAFFIC)).overlaps,
        ).toBeGreaterThan(0);
        await view!.resize(WIDTH, 900);
      }, 60_000);
    }

    it("a tab strip never scrolls vertically; negative control: the old negative margin is caught", async () => {
      // The alerts' tabs (the policy editor's layers are a section nav since PR 5d).
      await view!.navigate(`${origin}/security/alerts?scope=global`);
      await waitFor(".tabs-list .tab");
      const overflow = await view!.evaluate<number[]>(TAB_OVERFLOW);
      expect(overflow.length).toBeGreaterThan(0);
      expect(overflow.filter((px) => px > 0)).toEqual([]);
      // The style before the fix: a tab pulled 1px over the strip's edge.
      await view!.evaluate(`(() => {
        for (const tab of document.querySelectorAll(".tab")) tab.style.marginBottom = "-1px";
        for (const list of document.querySelectorAll(".tabs-list")) list.style.overflowY = "auto";
      })()`);
      const planted = await view!.evaluate<number[]>(TAB_OVERFLOW);
      expect(planted.some((px) => px > 0)).toBe(true);
    }, 60_000);

    it("a list entry's long reason wraps inside its cell; negative control: nowrap is caught", async () => {
      await view!.navigate(`${origin}/security/lists?scope=global`);
      await waitFor("td.lists-reason", "an old scraper range");
      expect(await view!.evaluate<number[]>(REASON_SPILL)).toEqual([0]);
      await view!.evaluate(
        `document.querySelector("td.lists-reason").style.whiteSpace = "nowrap"`,
      );
      const planted = await view!.evaluate<number[]>(REASON_SPILL);
      expect(planted[0]!).toBeGreaterThan(0);
    }, 60_000);

    it("a detail page's facts are a label/value grid; negative control: the browser's dl is caught", async () => {
      await view!.navigate(
        `${origin}/security/bans/${encodeURIComponent(banId)}`,
      );
      await waitFor('[data-testid="ban-facts"] dd');
      const facts = await view!.evaluate<
        { sameRow: boolean; ddIndent: number; ddMargin: number }[]
      >(factsOf('[data-testid="ban-facts"]'));
      expect(facts.length).toBeGreaterThan(3);
      expect(
        facts.filter((fact) => !fact.sameRow || fact.ddMargin !== 0),
      ).toEqual([]);
      // Without the kit's classes: the browser's dl, each value under its label.
      await view!.evaluate(
        `document.querySelector('[data-testid="ban-facts"]').className = ""`,
      );
      const planted = await view!.evaluate<
        { sameRow: boolean; ddIndent: number; ddMargin: number }[]
      >(factsOf('[data-testid="ban-facts"]'));
      expect(planted.every((fact) => !fact.sameRow && fact.ddMargin > 0)).toBe(
        true,
      );
    }, 60_000);

    it("the audit chain is a card with a header and a padded body; negative control: the bare card is caught", async () => {
      await view!.navigate(`${origin}/security/audit`);
      await waitFor('[data-testid="audit-checkpoint"]');
      const inset = `(() => {
        const card = document.querySelector('[data-testid="audit-chain"]').getBoundingClientRect();
        const text = document.querySelector('[data-testid="audit-checkpoint"]').getBoundingClientRect();
        return Math.round(text.left - card.left);
      })()`;
      expect(await view!.evaluate<number>(inset)).toBeGreaterThanOrEqual(12);
      expect(
        await view!.evaluate<boolean>(
          `document.querySelector('[data-testid="audit-chain"] .card-header [data-testid="audit-verify"]') !== null`,
        ),
      ).toBe(true);
      await view!.evaluate(
        `document.querySelector('[data-testid="audit-chain"] .card-body').className = ""`,
      );
      expect(await view!.evaluate<number>(inset)).toBeLessThan(12);
    }, 60_000);

    it("the policy editor reads the real schema and a service's locks and origins", async () => {
      await view!.navigate(
        `${origin}/security/policies?scope=service:web&tab=limits`,
      );
      await waitFor('[data-testid="item-origin-scanners"]', "Locked by Global");
      expect(
        await view!.evaluate<boolean>(
          `document.querySelector('[data-testid="item-override-scanners"]') === null`,
        ),
      ).toBe(true);
      await view!.navigate(
        `${origin}/security/policies?scope=service:web&tab=identity`,
      );
      await waitFor(
        '[data-testid="origin-trustCheck.threshold"]',
        "Inherited from Global",
      );
      // The page never scrolls sideways at a desktop width.
      expect(
        await view!.evaluate<boolean>(
          "document.documentElement.scrollWidth <= window.innerWidth",
        ),
      ).toBe(true);
    }, 60_000);

    it("the policy editor: its layers a column beside the form, a number sized to its value, its origin a chip on the label's row, its actions in a bar kept in view; negative controls", async () => {
      await view!.navigate(
        `${origin}/security/policies?scope=service:web&tab=identity`,
      );
      await waitFor(
        '[data-testid="origin-trustCheck.threshold"]',
        "Inherited from Global",
      );
      const measure = `(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const nav = rect(".section-nav"), body = rect(".section-nav-body");
        const field = document.querySelector('[data-testid="field-trustCheck.threshold"]');
        const label = field.querySelector(".field-label").getBoundingClientRect();
        const chip = rect('[data-testid="origin-trustCheck.threshold"]');
        const bar = document.querySelector('[data-testid="policy-bar"]');
        return {
          navBeside: nav.right <= body.left && Math.abs(nav.top - body.top) < 2,
          number: Math.round(rect('[data-testid="control-trustCheck.threshold"]').width),
          chipOnLabelRow: Math.abs((chip.top + chip.bottom) / 2 - (label.top + label.bottom) / 2) < 12,
          barSticky: getComputedStyle(bar).position === "sticky",
          barInView: bar.getBoundingClientRect().bottom <= window.innerHeight + 1,
        };
      })()`;
      const box = await view!.evaluate<PolicyEditorBox>(measure);
      expect(box).toEqual({
        navBeside: true,
        number: expect.any(Number),
        chipOnLabelRow: true,
        barSticky: true,
        barInView: true,
      });
      // About 12 characters of text, not the cell's 500 px or more.
      expect(box.number).toBeLessThan(160);
      // Without the kit's classes: the nav above, the number its cell's
      // width, the chip under the control, the bar where the page ends.
      await view!.evaluate(`(() => {
        document.querySelector(".section-nav-layout").className = "";
        document.querySelector('[data-testid="control-trustCheck.threshold"]').classList.remove("input--sm");
        document.querySelector('[data-testid="field-trustCheck.threshold"]').className = "";
        document.querySelector('[data-testid="policy-bar"]').className = "";
      })()`);
      const planted = await view!.evaluate<PolicyEditorBox>(measure);
      expect(planted.navBeside).toBe(false);
      expect(planted.number).toBeGreaterThan(160);
      expect(planted.chipOnLabelRow).toBe(false);
      expect(planted.barSticky).toBe(false);
    }, 60_000);

    it("the rule test's form: two fields a row, short ones sized to their value, Test kept in view at the window's bottom; negative control: the bare form", async () => {
      await view!.navigate(`${origin}/security/rules/test?scope=service:web`);
      await waitFor('[data-testid="test-run"]');
      const measure = `(() => {
        const rect = (id) => document.querySelector('[data-testid="' + id + '"]').getBoundingClientRect();
        const method = rect("test-method"), path = rect("test-path"), run = rect("test-run");
        return {
          pair: Math.abs(method.top - path.top) < 2 && path.left > method.right,
          method: Math.round(method.width),
          runInView: run.bottom <= window.innerHeight && run.top >= 0,
          longer: document.documentElement.scrollHeight > window.innerHeight,
        };
      })()`;
      const box = await view!.evaluate<RuleTestBox>(measure);
      // The form is longer than the window, so Test is in view only because
      // its bar sticks.
      expect(box.longer).toBe(true);
      expect(box.pair).toBe(true);
      expect(box.method).toBeLessThan(160);
      expect(box.runInView).toBe(true);
      await view!.evaluate(`(() => {
        for (const grid of document.querySelectorAll(".rule-test-form .form-grid")) grid.className = "";
        document.querySelector(".rule-test-form .action-bar").className = "";
      })()`);
      const planted = await view!.evaluate<RuleTestBox>(measure);
      expect(planted.pair).toBe(false);
      expect(planted.runInView).toBe(false);
    }, 60_000);

    it("with a sticky action bar on the page, toasts open at the top, clear of its buttons; negative control: at the bottom they cover Test", async () => {
      await view!.navigate(`${origin}/security/rules/test?scope=service:web`);
      await waitFor('[data-testid="test-run"]');
      // The viewport is empty until a toast shows, so a stand-in toast gives
      // it a size.
      const measure = `(() => {
        const viewport = document.querySelector(".toast-viewport");
        if (!viewport.querySelector("[data-stand-in]")) {
          const toast = document.createElement("p");
          toast.dataset.standIn = "";
          toast.className = "toast";
          toast.textContent = "Saved";
          viewport.append(toast);
        }
        const v = viewport.getBoundingClientRect();
        const run = document.querySelector('[data-testid="test-run"]').getBoundingClientRect();
        return v.bottom <= run.top || v.top >= run.bottom || v.right <= run.left;
      })()`;
      expect(await view!.evaluate<boolean>(measure)).toBe(true);
      // The toasts' place before PR 5d, at the bottom: over Test.
      await view!.evaluate(`(() => {
        const viewport = document.querySelector(".toast-viewport");
        viewport.style.top = "auto";
        viewport.style.bottom = "var(--space-4)";
      })()`);
      expect(await view!.evaluate<boolean>(measure)).toBe(false);
    }, 60_000);
  },
);
