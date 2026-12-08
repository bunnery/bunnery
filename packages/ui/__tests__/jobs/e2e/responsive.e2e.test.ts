/**
 * End-to-end, responsive: the real app in headless Chrome (`Bun.WebView`)
 * at 360px wide — a small phone — never scrolls the PAGE sideways. A kit
 * table is drawn as cards there (one card per row, below 720px), and other
 * wide content (the docs' code) scrolls inside its own container. happy-dom
 * has no layout, so only a browser can check this.
 *
 * Each screen is measured with `document.scrollingElement.scrollWidth <=
 * innerWidth`; a failure names the elements that stick out past the right
 * edge, outermost first, so the fix is findable.
 *
 * At 1440px, a laptop, the jobs and workers tables are tables and fit their
 * region without scrolling sideways (with a negative control).
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { JobsApi } from "@kingsleyweb/bun-jobs";
import { existsSync } from "node:fs";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi, MemoryDriver } from "@kingsleyweb/bun-jobs";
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

/** The viewport width checked: a small phone. */
const WIDTH = 360;

/** The queue the screens show, with a long name to stress the header. */
const QUEUE = "transactional-emails-eu-west";

/** The wide viewport checked: a laptop, where the tables are tables. */
const WIDE = 1440;

/** The queue the wide tables show. */
const WIDE_QUEUE = "receipts-eu-west";

/** A job id longer than its column, to stress the jobs table. */
const LONG_JOB_ID =
  "receipt/2026-12/eu-west/customer-000123456789/order-000987654321";

/** A failure longer than its column. */
const LONG_FAILURE =
  "SMTP 550 5.1.1 the recipient's mailbox is unavailable: the remote server refused the message after DATA";

/** A worker key longer than its column. */
const WORKER_KEY = "billing.receipts.send-receipts-eu-west-primary";

/** One table region at {@link WIDE}: whether it is drawn as cards, and its scroll and client widths. */
interface TableFit {
  /** The region's accessible name. */
  label: string;
  /** Whether its rows are cards rather than table rows. */
  cards: boolean;
  /** Its scroll width. */
  scroll: number;
  /** Its client width. */
  client: number;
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

/** What {@link MEASURE} returns. */
interface Measure {
  /** `innerWidth`. */
  viewport: number;
  /** The page's scroll width. */
  scrollWidth: number;
  /** Elements whose right edge passes the viewport, outside any scroll container of their own. */
  offenders: string[];
}

/**
 * Page-side: the page's scroll width against the viewport, and the elements
 * poking out. An element inside a container that scrolls horizontally is
 * fine (that is the point of the container), so it is not listed.
 */
const MEASURE = `(() => {
  const viewport = window.innerWidth;
  const scrollWidth = document.scrollingElement.scrollWidth;
  const clipped = (element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) return true;
    }
    return false;
  };
  const describe = (element) =>
    element.tagName.toLowerCase() +
    (element.id ? "#" + element.id : "") +
    (element.className && typeof element.className === "string"
      ? "." + element.className.trim().split(/\\s+/).join(".")
      : "") +
    " (right " + Math.round(element.getBoundingClientRect().right) + ")";
  const offenders = [];
  for (const element of document.body.querySelectorAll("*")) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.right > viewport + 0.5 && !clipped(element)) {
      offenders.push(describe(element));
    }
  }
  return { viewport, scrollWidth, offenders: offenders.slice(0, 12) };
})()`;

describe.skipIf(chromePath === undefined)(
  `responsive at ${WIDTH}px in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let jobs: BunJobs;
    let api: JobsApi;
    let app: BunHttpAdapter;
    let origin: string;
    let view: Bun.WebView | undefined;
    /** The Chrome profile this suite owns, deleted with the view. */
    let profile: ReturnType<typeof chromeProfile> | undefined;
    const pageConsole: string[] = [];
    /** The id of one seeded job, for its screen. */
    let jobId = "";

    beforeAll(async () => {
      jobs = new BunJobs({
        namespace: `ui-responsive-e2e-${crypto.randomUUID().slice(0, 8)}`,
        driver: new MemoryDriver(),
        publishEvents: true,
        logger: noopLogger,
      });
      api = createJobsApi({
        jobs,
        basePath: "/jobs-api",
        mode: "jobs",
        authorize: () => true,
        websocket: {},
        limits: { queueCacheMs: 0 },
        logger: noopLogger,
      });
      const ui = createJobsUi(
        { api, title: "Jobs responsive", dev: true, logger: noopLogger },
        { entry: DEFAULT_ENTRY },
      );
      app = new BunHttpAdapter();
      app.use(api.basePath, api.router);
      app.use(ui.basePath, ui.router);
      api.websocket?.attach(app);
      const server = await app.listen(0);
      origin = `http://127.0.0.1:${server.port}`;

      const queue = jobs.queue(QUEUE);
      for (let index = 0; index < 3; index++) {
        const job = await queue.add("send-a-rather-long-job-name", {
          to: `someone-${index}@example.com`,
        });
        jobId = job.id;
      }

      expect((await fetch(`${origin}/jobs`)).status).toBe(200);
      profile = chromeProfile("responsive");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          // Keeps headless Chrome off the desktop's display: its GPU process
          // connects to DISPLAY / WAYLAND_DISPLAY even headless, and a hung
          // compositor (2026-10-20) left the page rendering no frames, so the
          // suite hung. Bun.WebView cannot unset Chrome's environment; with GL
          // disabled Chrome never opens the display. As in
          // examples/bun-ui/jobs/shared/browser.ts.
          argv: ["--use-gl=disabled"],
        },
        // Chrome always writes a profile; owning the directory is what lets
        // this suite delete it (see `chromeProfile`).
        dataStore: profile.dataStore,
        width: WIDTH,
        height: 740,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
    }, 60_000);

    // Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await app?.close();
      await api?.close();
      await jobs?.close();
    }, 30_000);

    /** Opens `path`, waits for `ready`, and asserts nothing scrolls the page sideways. */
    async function expectNoSidewaysScroll(path: string, ready: string) {
      await view!.navigate(`${origin}/jobs${path}`);
      const shown = await view!.evaluate<boolean>(
        waitForSelector(ready, 15_000),
      );
      if (!shown) {
        throw new Error(
          `${path}: ${ready} never appeared; page console:\n${pageConsole.join("\n")}`,
        );
      }
      const measure = await view!.evaluate<Measure>(MEASURE);
      expect(measure.viewport).toBe(WIDTH);
      if (measure.scrollWidth > measure.viewport) {
        throw new Error(
          `${path}: the page is ${measure.scrollWidth}px wide in a ${measure.viewport}px viewport; sticking out:\n${measure.offenders.join("\n")}`,
        );
      }
    }

    it("the Overview fits", async () => {
      await expectNoSidewaysScroll("/", `[data-testid="queue-row-${QUEUE}"]`);
    }, 30_000);

    it("a queue screen fits: its jobs table is cards, as wide as the phone", async () => {
      await expectNoSidewaysScroll(
        `/queues/${QUEUE}`,
        '[data-testid^="job-row-"]',
      );
      // Each row is a card, and the table needs no sideways scroll at all.
      const table = await view!.evaluate<{
        cards: boolean;
        row: string;
        scroll: number;
        client: number;
      }>(
        `(() => { const wrap = document.querySelector(".table-wrap"); const row = wrap.querySelector('[data-testid^="job-row-"]'); return { cards: wrap.hasAttribute("data-cards"), row: getComputedStyle(row).display, scroll: wrap.scrollWidth, client: wrap.clientWidth }; })()`,
      );
      expect(table.cards).toBe(true);
      expect(table.row).not.toBe("table-row");
      expect(table.scroll).toBeLessThanOrEqual(table.client);
      // The state tabs keep their width and scroll as a strip: no label is
      // squeezed into the next one.
      const squeezed = await view!.evaluate<string[]>(
        `[...document.querySelectorAll('[role="tablist"][aria-label="Job states"] [role="tab"]')].filter((tab) => tab.scrollWidth > tab.clientWidth + 1).map((tab) => tab.textContent)`,
      );
      expect(squeezed).toEqual([]);
    }, 30_000);

    it("a queue's job filters fold behind the toolbar's Filters button", async () => {
      await expectNoSidewaysScroll(
        `/queues/${QUEUE}`,
        '[data-testid^="job-row-"]',
      );
      const bar = await view!.evaluate<{
        search: boolean;
        names: boolean;
        open: string | null;
      }>(
        `(() => { const bar = document.querySelector('form[aria-label="Filter jobs"]'); const names = [...bar.querySelectorAll("label")].find((label) => label.textContent === "Names"); return { search: !!bar.querySelector(".toolbar-search input[type=search]"), names: !!names && names.closest('[data-testid="toolbar-panel"]') !== null && names.closest('[data-testid="toolbar-panel"]').hidden, open: bar.querySelector('[data-testid="toolbar-more"]')?.getAttribute("aria-expanded") ?? null }; })()`,
      );
      // The search stays in the bar; Names waits in the closed panel.
      expect(bar).toEqual({ search: true, names: true, open: "false" });
    }, 30_000);

    // Runners are not routed in this suite's `mode: "jobs"`.
    it("the Queues and Workers lists fit", async () => {
      await expectNoSidewaysScroll(
        "/queues",
        `[data-testid="queue-row-${QUEUE}"]`,
      );
      await expectNoSidewaysScroll(
        "/workers",
        '[data-testid="worker-filters"]',
      );
    }, 30_000);

    it("a job screen fits, its summary first", async () => {
      await expectNoSidewaysScroll(
        `/queues/${QUEUE}/jobs/${encodeURIComponent(jobId)}`,
        '[data-testid="job-id"]',
      );
      // One column on a phone: the side (the summary) above the record.
      const order = await view!.evaluate<{ side: number; main: number }>(
        `(() => ({ side: document.querySelector(".detail-layout-side").getBoundingClientRect().top, main: document.querySelector(".detail-layout-main").getBoundingClientRect().top }))()`,
      );
      expect(order.side).toBeLessThan(order.main);
    }, 30_000);

    it("the HTTP docs fit, on the index and on an operation", async () => {
      await expectNoSidewaysScroll("/docs/http", "a.http-op-link");
      await expectNoSidewaysScroll(
        "/docs/http/pauseQueue",
        '[data-testid="http-operation"]',
      );
    }, 30_000);

    it("the WebSocket docs fit", async () => {
      await expectNoSidewaysScroll("/docs/ws", '[data-testid="ws-main"]');
    }, 30_000);

    it("the Events console fits", async () => {
      await expectNoSidewaysScroll("/events", '[data-testid="events-screen"]');
    }, 30_000);

    it("negative control: an element wider than the phone is caught and named", async () => {
      await view!.navigate(`${origin}/jobs/events`);
      await view!.evaluate<boolean>(
        waitForSelector('[data-testid="events-screen"]', 15_000),
      );
      const measure = await view!.evaluate<Measure>(`(() => {
        const wide = document.createElement("div");
        wide.className = "too-wide";
        wide.style.width = "600px";
        wide.style.height = "1px";
        document.querySelector("main").appendChild(wide);
        return ${MEASURE};
      })()`);
      expect(measure.scrollWidth).toBeGreaterThan(measure.viewport);
      expect(measure.offenders.some((line) => line.includes("too-wide"))).toBe(
        true,
      );
    }, 30_000);

    /**
     * At 1440px, a laptop, the jobs and workers tables are drawn as tables
     * and fit their region: the Id column (and a job's failure, a worker's
     * id and host) give way, cut with an ellipsis, and a worker's actions
     * stack in one narrow column. Long values are seeded on purpose.
     */
    describe(`at ${WIDE}px, the jobs and workers tables fit without scrolling sideways`, () => {
      let wide: Bun.WebView | undefined;
      let wideProfile: ReturnType<typeof chromeProfile> | undefined;
      let worker:
        | { close: (options?: { timeout?: number }) => Promise<void> }
        | undefined;

      beforeAll(async () => {
        const queue = jobs.queue(WIDE_QUEUE);
        await queue.add(
          "send-receipt",
          { to: "a@example.com" },
          { jobId: LONG_JOB_ID, attempts: 1 },
        );
        for (let index = 0; index < 3; index++) {
          await queue.add("send-receipt", { index }, { attempts: 1 });
        }
        const running = jobs.worker(
          WIDE_QUEUE,
          async () => {
            throw new Error(LONG_FAILURE);
          },
          { key: WORKER_KEY },
        );
        worker = running;
        void running.run();
        const deadline = Date.now() + 15_000;
        while ((await queue.count()).dead < 4) {
          if (Date.now() > deadline) {
            throw new Error("the seeded jobs never failed");
          }
          await Bun.sleep(50);
        }
        wideProfile = chromeProfile("responsive-wide");
        wide = new Bun.WebView({
          backend: {
            type: "chrome",
            url: false,
            path: chromePath,
            argv: ["--use-gl=disabled"],
          },
          dataStore: wideProfile.dataStore,
          width: WIDE,
          height: 900,
          console: (type, ...args) => {
            pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
          },
        });
      }, 60_000);

      afterAll(async () => {
        wide?.close();
        await wideProfile?.remove();
        await worker?.close({ timeout: 1_000 });
      }, 30_000);

      /** Opens `path` at {@link WIDE}, waits for `ready`, and measures every table region (after `plant`, page-side code run first). */
      async function tables(path: string, ready: string, plant = "") {
        await wide!.navigate(`${origin}/jobs${path}`);
        const shown = await wide!.evaluate<boolean>(
          waitForSelector(ready, 15_000),
        );
        if (!shown) {
          throw new Error(
            `${path}: ${ready} never appeared; page console:\n${pageConsole.join("\n")}`,
          );
        }
        return wide!.evaluate<TableFit[]>(`(() => {
          ${plant}
          return [...document.querySelectorAll(".table-wrap")].map((wrap) => ({
            label: wrap.getAttribute("aria-label") ?? "",
            cards: getComputedStyle(wrap.querySelector("tr")).display !== "table-row",
            scroll: wrap.scrollWidth,
            client: wrap.clientWidth,
          }));
        })()`);
      }

      /** Fails naming every table region that scrolls sideways. */
      function expectFits(path: string, fits: TableFit[]) {
        expect(fits.length).toBeGreaterThan(0);
        const scrolling = fits.filter(
          (fit) => fit.cards || fit.scroll > fit.client,
        );
        if (scrolling.length > 0) {
          throw new Error(
            `${path}: ${scrolling.map((fit) => `"${fit.label}" ${fit.cards ? "is cards" : `scrolls (${fit.scroll}px in ${fit.client}px)`}`).join("; ")}`,
          );
        }
      }

      it("a queue's jobs table fits; a long id is cut, whole in its title and its link's name", async () => {
        const path = `/queues/${WIDE_QUEUE}`;
        expectFits(
          path,
          await tables(path, `[data-testid="job-row-${LONG_JOB_ID}"]`),
        );
        const link = await wide!.evaluate<{
          name: string;
          title: string;
          href: string;
          cut: boolean;
        }>(
          `(() => { const link = document.querySelector('[data-testid="job-row-${LONG_JOB_ID}"] .job-id a'); return { name: link.textContent, title: link.title, href: link.getAttribute("href"), cut: link.scrollWidth > link.clientWidth }; })()`,
        );
        expect(link.name).toBe(LONG_JOB_ID);
        expect(link.title).toBe(LONG_JOB_ID);
        expect(link.href).toContain(encodeURIComponent(LONG_JOB_ID));
        expect(link.cut).toBe(true);
      }, 30_000);

      it("the Workers list and a worker's instances fit, with the actions column", async () => {
        const row = '[data-testid^="worker-row-"] .worker-actions';
        expectFits("/workers", await tables("/workers", row));
        const path = `/workers/${WIDE_QUEUE}/${encodeURIComponent(WORKER_KEY)}`;
        expectFits(path, await tables(path, row));
      }, 30_000);

      it("negative control: an Id column that does not give way is caught", async () => {
        const path = `/queues/${WIDE_QUEUE}`;
        const fits = await tables(
          path,
          `[data-testid="job-row-${LONG_JOB_ID}"]`,
          `for (const cell of document.querySelectorAll(".job-id, .job-failure")) { cell.style.maxWidth = "none"; }`,
        );
        expect(() => expectFits(path, fits)).toThrow(/scrolls/);
      }, 30_000);
    });
  },
);
