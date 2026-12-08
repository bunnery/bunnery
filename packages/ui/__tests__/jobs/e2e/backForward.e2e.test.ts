/**
 * End-to-end, the live socket and the back/forward cache (#959): the real
 * jobs UI in headless Chrome (`Bun.WebView`) beside a real `createJobsApi()`.
 *
 * The shell is served `no-store`, and Chrome keeps no such page in its
 * back/forward cache today, so a left page's socket closes with the page.
 * That is Chrome's choice, not the UI's: served without `no-store`, Chrome
 * kept the page and the API held its session for all of the 150 s measured,
 * until the page came back. So this suite takes the header off for the
 * shell, in its own router (a test-only middleware, no option), and asserts:
 *
 * - a page the operator leaves gives its live session back at once;
 * - the page restored from that cache (`history.back()`, the same document)
 *   holds exactly one session again, its first subscribe resumes where the
 *   stream was, and the page reads "Live".
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { JobsApi } from "@kingsleyweb/bun-jobs";
import type { RouterHandler } from "@kingsleyweb/bun-common";
import { existsSync } from "node:fs";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi, MemoryDriver } from "@kingsleyweb/bun-jobs";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { buildAssets, DEFAULT_ENTRY } from "../../../lib/jobs/assets";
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

/** The first Chrome that exists, if any. */
const chromePath = CHROME_CANDIDATES.find((path) => existsSync(path));

/** The longest a left page may keep its session: "at once", with room for a busy machine. */
const RELEASED_WITHIN_MS = 2_000;

/** The longest a restored page may take to hold its session again. */
const REOPENED_WITHIN_MS = 5_000;

/**
 * Page-side, before the app's own scripts: a mark the page keeps only while
 * it is the same document (a page restored from the cache keeps it; a fresh
 * load starts over), and each live socket's subscribe frames.
 */
const PROBE = `
window.__kept = Math.random();
window.__sockets = [];
const Native = window.WebSocket;
window.WebSocket = class extends Native {
  constructor(url, protocols) {
    super(url, protocols);
    window.__sockets.push([]);
  }
  send(data) {
    const frames = window.__sockets.at(-1);
    try {
      const frame = JSON.parse(data);
      if (frame.op === "subscribe") frames.push({ channels: frame.channels.length, resume: frame.resume !== undefined });
    } catch {}
    return super.send(data);
  }
};
`;

/** A subscribe frame a socket sent. */
interface Subscribe {
  /** How many channels it named. */
  channels: number;
  /** Whether it carried `resume`. */
  resume: boolean;
}

/**
 * Takes the shell's `Cache-Control: no-store` off, so Chrome may keep the
 * page in its back/forward cache: `res.setHeader` drops that one header.
 */
const cacheableShell: RouterHandler = (_req, res, next) => {
  const set = res.setHeader.bind(res);
  res.setHeader = (name, value) =>
    name.toLowerCase() === "cache-control" && value === "no-store"
      ? res
      : set(name, value);
  next();
};

describe.skipIf(chromePath === undefined)(
  `jobs UI live socket across the back/forward cache in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let jobs: BunJobs;
    let api: JobsApi;
    let app: BunHttpAdapter;
    let origin: string;
    let view: Bun.WebView | undefined;
    /** The Chrome profile this suite owns, deleted with the view. */
    let profile: ReturnType<typeof chromeProfile> | undefined;

    beforeAll(async () => {
      jobs = new BunJobs({
        namespace: `ui-e2e-bf-${crypto.randomUUID().slice(0, 8)}`,
        driver: new MemoryDriver(),
        publishEvents: true,
        logger: noopLogger,
      });
      jobs.queue("emails");
      api = createJobsApi({
        jobs,
        basePath: "/jobs-api",
        mode: "jobs",
        authorize: () => true,
        logger: noopLogger,
      });
      // `dev: true`: the real app from source, whatever dist/ holds.
      const ui = createJobsUi(
        { api, title: "Jobs e2e", dev: true, logger: noopLogger },
        { entry: DEFAULT_ENTRY },
      );
      app = new BunHttpAdapter();
      app.use(api.basePath, api.router);
      app.use(ui.basePath, cacheableShell);
      app.use(ui.basePath, ui.router);
      // A plain page of the host's to leave to.
      app.get("/blank", (_req, res) => {
        res.type("html").send("<!doctype html><title>blank</title><p>blank");
      });
      api.websocket?.attach(app);
      const server = await app.listen(0);
      origin = `http://127.0.0.1:${server.port}`;
      // Build before the browser asks, so the page load is not the build.
      const warm = await fetch(`${origin}/jobs`);
      if (warm.status !== 200) {
        await buildAssets({ entry: DEFAULT_ENTRY });
        throw new Error(`the shell answered ${warm.status}`);
      }
      // The control: the shell is served without no-store.
      expect(warm.headers.get("cache-control")).not.toBe("no-store");

      profile = chromeProfile("back-forward");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath!,
          // As in smoke.e2e.test.ts: keeps headless Chrome off the display.
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 1280,
        height: 800,
      });
    }, 60_000);

    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await app?.close();
      await api?.close();
      await jobs?.close();
    }, 30_000);

    /** The live sessions the API holds. */
    const sessions = () => api.websocket!.sessions;

    /** Evaluates in the page; `fallback` while it is navigating. */
    // A function, not a generic arrow: `domLeak.test.ts` scans every test
    // file as TSX, where `<T>(` would open a tag.
    function evaluate<T>(script: string, fallback: T): Promise<T> {
      return view!.evaluate<T>(script).catch(() => fallback);
    }

    /** Waits until `check()` holds, up to `ms`, or fails naming `what`. */
    async function until(
      what: string,
      check: () => boolean | Promise<boolean>,
      ms: number,
    ) {
      const started = Date.now();
      while (!(await check())) {
        if (Date.now() - started > ms) {
          throw new Error(
            `${what}: not within ${ms} ms (${sessions()} live sessions held)`,
          );
        }
        await Bun.sleep(25);
      }
    }

    /** True once the header's badge reads live. */
    const live = () =>
      evaluate<boolean>(
        `document.querySelector('[data-testid="live-status"]')?.getAttribute("data-state") === "live"`,
        false,
      );

    it("a left page gives its live session back at once; restored, it resumes on one socket", async () => {
      await view!.navigate(`${origin}/blank`);
      await view!.cdp("Page.addScriptToEvaluateOnNewDocument", {
        source: PROBE,
      });
      await view!.navigate(`${origin}/jobs`);
      await until("the page goes live", live, 15_000);
      await until("one session held", () => sessions() === 1, 10_000);
      await until(
        "the page subscribes",
        async () =>
          (await evaluate<Subscribe[][]>("window.__sockets", [])).some(
            (frames) => frames.length > 0,
          ),
        10_000,
      );
      const kept = await evaluate<number>("window.__kept", 0);
      const before = (await evaluate<Subscribe[][]>("window.__sockets", []))
        .length;

      // Left: the session is given back at once, not when Chrome evicts the page.
      await view!.navigate(`${origin}/blank`);
      await until(
        "the left page's session is given back",
        () => sessions() === 0,
        RELEASED_WITHIN_MS,
      );

      // Back (the page's own history.back(), after this evaluation returns):
      // the same document, restored from the cache.
      await evaluate("void setTimeout(() => history.back(), 0)", undefined);
      await until(
        "the page comes back from the back/forward cache",
        () =>
          evaluate<boolean>(
            `window.__kept === ${kept} && !!document.querySelector('[data-testid="app-ready"]')`,
            false,
          ),
        10_000,
      );
      await until(
        "the restored page holds its session again",
        () => sessions() === 1,
        REOPENED_WITHIN_MS,
      );
      await until("the restored page reads Live", live, REOPENED_WITHIN_MS);
      // Settled: still exactly one session, on one new socket that resumed.
      await Bun.sleep(500);
      expect(sessions()).toBe(1);
      const after = (
        await evaluate<Subscribe[][]>("window.__sockets", [])
      ).slice(before);
      expect(after).toHaveLength(1);
      const [first] = after[0];
      expect(first.channels).toBeGreaterThan(0);
      expect(first.resume).toBe(true);
      expect(
        await evaluate<string>(
          `document.querySelector('[data-testid="live-status"]')?.textContent ?? ""`,
          "",
        ),
      ).toContain("Live");
    }, 60_000);
  },
);
