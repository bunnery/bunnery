/**
 * End-to-end, the kit's idle guard in headless Chrome (`Bun.WebView`), on a
 * page of its own (`__tests__/kit/app/idleFixture.tsx`, over the fake
 * server the DOM tests use): what happy-dom cannot show.
 *
 * - The popup sits above a dialog the page had open (the top layer), starts
 *   on "Stay signed in", keeps Tab inside and ignores Escape.
 * - It fades in and out in 200 ms (its leaving is a running transition
 *   after `close()`), and not at all under reduced motion.
 * - Locked, nothing of the page is in the document and the query and title
 *   are neutral; unlocking puts back the typed input, the page's dialog as a
 *   modal, and the scroll position.
 * - The accessibility checks the security UI's suite runs (`a11yChecks.ts`:
 *   names, placeholders, contrast in both themes, visible focus, no sideways
 *   scroll) on the warning, the last seconds, the lock screen with a wrong
 *   try and the signed-out screen, at 390, 768 and 1440 px.
 *
 * With `IDLE_SHOTS_DIR` set it saves a screenshot of each state at 390 and
 * 1440 px in both themes there (for a person to look at; nothing asserts on
 * them). Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the
 * search).
 */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chromeProfile } from "../../jobs/e2e/profile";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  FOCUSED,
} from "../../security/e2e/a11yChecks";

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
const SHOTS = process.env.IDLE_SHOTS_DIR;

/** The fixture's entry. */
const ENTRY = join(import.meta.dir, "..", "app", "idleFixture.tsx");

/** The fixture page's own few styles: its header nav, form and list. */
const FIXTURE_CSS = `
.fixture-nav { display: flex; gap: 16px; margin-left: 24px; }
.fixture-nav a { color: var(--text); }
.fixture-form { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; margin: 16px 0; }
.fixture-form .field { flex: 1 1 260px; }
.fixture-list { margin: 0; padding-left: 20px; line-height: 2; }
`;

/** The frame's landmarks, which a covered page has none of. */
const FRAME_LANDMARKS = ["landmark: no nav", "landmark: no banner (header)"];

/** A state the tests show, by what sets it up. */
interface State {
  /** Its name, in test titles and screenshot file names. */
  name: string;
  /** The fixture's query. */
  query: string;
  /** Page-side setup: puts the page in the state. */
  setup: string;
  /** What shows once it is. */
  ready: string;
}

/** Page-side: a session's end `ms` from now, and the tab asked to re-sync, as after activity elsewhere. */
const endsIn = (ms: number) =>
  `(() => { __idle.server.endsAt = Date.now() + ${ms}; document.dispatchEvent(new Event("visibilitychange")); return true; })()`;

const STATES: readonly State[] = [
  {
    name: "warning",
    query: "",
    setup: endsIn(47_400),
    ready: ".idle-warning[open]",
  },
  {
    name: "last-seconds",
    query: "onExpire=lock",
    setup: endsIn(8_400),
    ready: ".idle-warning[open][data-urgent]",
  },
  {
    name: "locked",
    query: "onExpire=lock&unlockWith=password%2Btotp",
    setup: `(async () => {
      __idle.server.state = "locked";
      __idle.server.wrongTries = 2;
      __idle.tracker.refused("locked");
      for (let i = 0; i < 100 && !document.querySelector("[data-testid=idle-lock]"); i++) await new Promise((r) => setTimeout(r, 10));
      await __idle.tracker.unlock({ password: "nope", code: "000000" });
      return true;
    })()`,
    ready: "[data-testid=idle-lock-failure]:not(:empty)",
  },
  {
    name: "signed-out",
    query: "",
    setup: `(() => { __idle.tracker.signOut(); return true; })()`,
    ready: "[data-testid=idle-signed-out] .btn",
  },
];

describe.skipIf(chromePath === undefined)(
  `the kit's idle guard in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let server: ReturnType<typeof Bun.serve>;
    let view: InstanceType<typeof Bun.WebView>;
    let profile: ReturnType<typeof chromeProfile>;
    const pageConsole: string[] = [];

    /** Runs `script` in the page. */
    function evaluate<T>(script: string): Promise<T> {
      return view.evaluate<T>(script);
    }

    /** Waits until `selector` matches, failing after `ms`. */
    async function waitFor(selector: string, ms = 5_000): Promise<void> {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (
          await evaluate<boolean>(
            `!!document.querySelector(${JSON.stringify(selector)})`,
          )
        )
          return;
        await Bun.sleep(20);
      }
      throw new Error(
        `${selector} never showed; console: ${pageConsole.join(" | ")}`,
      );
    }

    /** Opens the fixture with `query` at `width`, in `theme`, motion as asked. */
    async function open(
      query: string,
      width = 1440,
      theme: "light" | "dark" = "light",
      reduced = false,
    ): Promise<void> {
      const url = `${server.url.origin}/bans?ip=203.0.113.7${query === "" ? "" : `&${query}`}`;
      // Navigating first: a view resizes only once it shows a page (oven-sh/bun#49900).
      await view.navigate(url);
      await view.resize(width, width < 500 ? 844 : 900);
      await view.cdp("Emulation.setEmulatedMedia", {
        features: [
          {
            name: "prefers-reduced-motion",
            value: reduced ? "reduce" : "no-preference",
          },
        ],
      });
      await view.navigate(url);
      await waitFor("[data-testid=list]");
      // A person's click: the page has focus (as one a person used does;
      // a page that never had it matches neither :focus nor
      // :focus-visible), and the last input was the pointer.
      await view.click("h1");
      await evaluate(
        `(document.documentElement.setAttribute("data-theme", "${theme}"), true)`,
      );
    }

    /** Puts the page in `state` and waits for it to settle (its fade included). */
    async function enter(state: State): Promise<void> {
      await evaluate(state.setup);
      await waitFor(state.ready);
      await Bun.sleep(300);
    }

    /** Sets an input's value as typing would, by selector. */
    const typeInto = (selector: string, value: string) =>
      evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`);

    beforeAll(async () => {
      const built = await Bun.build({
        entrypoints: [ENTRY],
        target: "browser",
        define: { "process.env.NODE_ENV": '"production"' },
      });
      if (!built.success) throw new AggregateError(built.logs, "build failed");
      const js = built.outputs.find((output) => output.kind === "entry-point")!;
      const css = built.outputs.find((output) => output.path.endsWith(".css"));
      const script = await js.text();
      const style = `${(await css?.text()) ?? ""}\n${FIXTURE_CSS}`;
      server = Bun.serve({
        port: 0,
        fetch: (request) => {
          const { pathname } = new URL(request.url);
          if (pathname === "/app.js")
            return new Response(script, {
              headers: { "content-type": "text/javascript" },
            });
          if (pathname === "/app.css")
            return new Response(style, {
              headers: { "content-type": "text/css" },
            });
          return new Response(
            `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bans — Security</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`,
            { headers: { "content-type": "text/html" } },
          );
        },
      });
      profile = chromeProfile("idle");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 1440,
        height: 900,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
      if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });
    }, 120_000);

    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await server?.stop(true);
    }, 30_000);

    it("the popup sits above an open dialog of the page, starts on Stay signed in, keeps Tab inside and ignores Escape", async () => {
      await open("");
      await view.click("[data-testid=open-details]");
      await waitFor("dialog.dialog[open]");
      await enter(STATES[0]!);
      const top = await evaluate<{ inside: boolean; modals: number }>(`(() => {
        const popup = document.querySelector(".idle-warning");
        const box = popup.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { inside: popup.contains(hit), modals: document.querySelectorAll("dialog:modal").length };
      })()`);
      expect(top).toEqual({ inside: true, modals: 2 });
      expect(
        await evaluate<string>("document.activeElement?.textContent ?? ''"),
      ).toBe("Stay signed in");
      // A ring on it, though the last thing the person did was a click
      // (where Chrome's :focus-visible would show none).
      expect(
        (await evaluate<{ visible: boolean } | null>(FOCUSED))?.visible,
      ).toBe(true);
      const stops: string[] = [];
      for (let i = 0; i < 4; i++) {
        await view.press("Tab");
        stops.push(
          await evaluate<string>(
            `(document.activeElement?.closest(".idle-warning") ? "in:" : "out:") + document.activeElement?.textContent`,
          ),
        );
      }
      expect(stops).toEqual([
        "in:Sign out now",
        "in:Stay signed in",
        "in:Sign out now",
        "in:Stay signed in",
      ]);
      await view.press("Escape");
      await Bun.sleep(300);
      expect(
        await evaluate<boolean>("document.querySelector('.idle-warning').open"),
      ).toBe(true);
      expect(
        await evaluate<string>(
          "document.querySelector('[data-testid=idle-countdown]').textContent",
        ),
      ).toMatch(/^0:4\d$/);
    }, 60_000);

    it("fades in and out in 200 ms, its leaving included; under reduced motion, not at all", async () => {
      const leaving = `(() => {
        const popup = document.querySelector(".idle-warning");
        const before = getComputedStyle(popup).transitionDuration;
        [...popup.querySelectorAll("button")].find((b) => b.textContent === "Stay signed in").click();
        return new Promise((resolve) => setTimeout(() => {
          resolve({ before, open: popup.open, display: getComputedStyle(popup).display, running: popup.getAnimations().length });
        }, 60));
      })()`;
      await open("");
      await enter(STATES[0]!);
      const normal = await evaluate<{
        before: string;
        open: boolean;
        display: string;
        running: number;
      }>(leaving);
      expect(normal.before.split(", ")).toContain("0.2s");
      expect(normal.open).toBe(false);
      // Closed, yet still shown and fading: its leaving is animated.
      expect(normal.display).toBe("block");
      expect(normal.running).toBeGreaterThan(0);

      await open("", 1440, "light", true);
      await enter(STATES[0]!);
      const reduced = await evaluate<{
        before: string;
        display: string;
        running: number;
      }>(leaving);
      // Instant (base.css's 0.01ms): read from the CSS, then wait for the
      // frame it ends in, which a loaded machine can hold past 60 ms.
      expect(
        reduced.before
          .split(", ")
          .every((one) => Number.parseFloat(one) <= 0.001),
      ).toBe(true);
      expect(
        await evaluate<string>(`new Promise((resolve) => {
          const popup = document.querySelector(".idle-warning");
          const until = Date.now() + 5000;
          const look = () => {
            const display = getComputedStyle(popup).display;
            if (display === "none" || Date.now() > until) resolve(display);
            else requestAnimationFrame(look);
          };
          look();
        })`),
      ).toBe("none");
    }, 60_000);

    it("locked: nothing of the page in the document, a neutral title and query; unlocking puts back the input, the open dialog and the scroll", async () => {
      await open("onExpire=lock");
      await typeInto("[data-testid=reason]", "draft reason");
      await view.click("[data-testid=open-details]");
      await waitFor("dialog.dialog[open]");
      await typeInto("[data-testid=note]", "draft note");
      await evaluate("(window.scrollTo(0, 400), true)");
      const before = await evaluate<number>("window.scrollY");
      expect(before).toBeGreaterThan(0);

      await evaluate(
        `(() => { __idle.server.state = "locked"; __idle.tracker.refused("locked"); return true; })()`,
      );
      await waitFor("[data-testid=idle-lock]");
      const locked = await evaluate<{
        address: boolean;
        drafts: boolean;
        title: string;
        search: string;
        modals: number;
        focus: string;
      }>(`({
        address: document.documentElement.outerHTML.includes("203.0.113.7"),
        drafts: document.documentElement.outerHTML.includes("draft"),
        title: document.title,
        search: location.search,
        modals: document.querySelectorAll("dialog:modal").length,
        focus: document.activeElement?.getAttribute("type") ?? "",
      })`);
      expect(locked).toEqual({
        address: false,
        drafts: false,
        title: "Security is locked",
        search: "",
        modals: 0,
        focus: "password",
      });

      await typeInto("input[type=password]", "correct horse");
      await view.click("button[type=submit]");
      await waitFor("[data-testid=reason]");
      await Bun.sleep(300);
      const back = await evaluate<{
        reason: string;
        note: string;
        modal: boolean;
        scroll: number;
        title: string;
        search: string;
      }>(`({
        reason: document.querySelector("[data-testid=reason]").value,
        note: document.querySelector("[data-testid=note]")?.value ?? "",
        modal: !!document.querySelector("dialog.dialog")?.matches(":modal"),
        scroll: window.scrollY,
        title: document.title,
        search: location.search,
      })`);
      expect(back).toEqual({
        reason: "draft reason",
        note: "draft note",
        modal: true,
        scroll: before,
        title: "Bans — Security",
        search: "?ip=203.0.113.7&onExpire=lock",
      });
    }, 60_000);

    for (const state of STATES) {
      it(`${state.name}: names, placeholders, contrast in both themes, visible focus, and no sideways scroll at 390, 768 and 1440 px`, async () => {
        const problems: string[] = [];
        for (const width of [1440, 768, 390]) {
          await open(state.query, width);
          await enter(state);
          problems.push(
            ...(await evaluate<string[]>(CHECK_STRUCTURE))
              .filter(
                (line) =>
                  !(state.name === "locked" || state.name === "signed-out") ||
                  !FRAME_LANDMARKS.includes(line),
              )
              .map((line) => `${width}: ${line}`),
          );
          for (const theme of ["light", "dark"] as const) {
            await evaluate(
              `(document.documentElement.setAttribute("data-theme", "${theme}"), true)`,
            );
            await Bun.sleep(50);
            problems.push(
              ...(await evaluate<string[]>(CHECK_CONTRAST)).map(
                (line) => `${width} ${theme}: ${line}`,
              ),
            );
          }
          problems.push(
            ...(await evaluate<string[]>(CHECK_WIDTH)).map(
              (line) => `${width}: ${line}`,
            ),
          );
          // Keyboard focus is visible where it starts and on the next stop.
          for (let i = 0; i < 2; i++) {
            const focused = await evaluate<{
              at: string;
              visible: boolean;
            } | null>(FOCUSED);
            if (focused !== null && !focused.visible)
              problems.push(
                `${width}: focus: no visible indicator on ${focused.at}`,
              );
            await view.press("Tab");
          }
        }
        expect(problems).toEqual([]);
      }, 120_000);
    }

    it.skipIf(SHOTS === undefined)(
      "saves a screenshot of each state at 390 and 1440 px, light and dark",
      async () => {
        for (const state of STATES) {
          for (const width of [390, 1440]) {
            for (const theme of ["light", "dark"] as const) {
              await open(state.query, width, theme);
              await enter(state);
              const png = await view.screenshot({ encoding: "buffer" });
              await Bun.write(
                join(SHOTS!, `${state.name}-${width}-${theme}.png`),
                png,
              );
            }
          }
        }
      },
      240_000,
    );
  },
);
