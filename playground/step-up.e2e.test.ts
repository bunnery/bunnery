/**
 * The security UI's step-up, end to end in headless Chrome (`Bun.WebView`),
 * through the playground's own sign-in page in a real popup: the admin is
 * signed in with a password and a TOTP code, the session ages past
 * `STEP_UP_MAX_AGE`, and a bulk lift of two bans asks for a step-up. The
 * popup opens on `/playground/sign-in?step-up=1`, the password goes in,
 * then the code, and the lift is retried and done.
 *
 * What it guards: the main tab stays signed in all the way through. With
 * better-auth's two-factor plugin a password sign-in that still needs its
 * code expires the session cookie it answers with; forwarded to the
 * browser, that cookie signed the main tab out halfway through the step-up
 * (its next read was a `401`, and the UI sent it to the sign-in page), so
 * the lift was never retried. Negative control: with the sign-in page
 * forwarding every cookie again, the read in the middle is a `401` and the
 * lift never lands.
 *
 * Skips visibly with no Chrome (`BUN_CHROME_PATH` points at one).
 *
 * ```bash
 * cd playground && bun run test:step-up
 * ```
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { BunHttpAdapter, getPort } from "@kingsleyweb/bun-common";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { PlaygroundAuth } from "./auth";
import type { SecurityDemo } from "./security";
import { createPlaygroundAuth, OPERATOR_PASSWORD, OPERATORS } from "./auth";
import { mountSignIn, SIGN_IN_PATH } from "./sign-in";
import { totpCode } from "./totp";
import {
  mountSecurityDemo,
  SECURITY_API_BASE,
  SECURITY_UI_BASE,
} from "./security";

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

/** The admin, who steps up. */
const ADMIN = OPERATORS[0].email;

/** The two bans to lift, an address and a range holding it; and the filter that finds both. */
const BANNED = ["203.0.113.99", "203.0.113.0/24"];
const FILTER = "203.0.113.99";

/** A directory under the playground's ignored `.data/`, removed after. */
function dataDir(prefix: string): string {
  const parent = join(import.meta.dir, ".data");
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, prefix));
}

let app: BunHttpAdapter;
let demo: SecurityDemo;
let playgroundAuth: PlaygroundAuth;
let origin: string;
let view: Bun.WebView;
let profile: string;
let demoData: string;

/**
 * Waits until the page's `check` (an expression) is truthy, at most `ms`;
 * whether it was. Checked from here, a step at a time, so a page that
 * navigates meanwhile (a form posting) is simply asked again.
 */
async function pageUntil(check: string, ms = 20_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      if (
        await view.evaluate<boolean>(
          `(() => { try { return Boolean(${check}); } catch { return false; } })()`,
        )
      )
        return true;
    } catch {
      // The page navigated under the evaluation: ask again.
    }
    await Bun.sleep(50);
  }
  return false;
}

/** Waits for `check`, failing with what the page shows when it never holds. */
async function waitFor(check: string, what: string, ms = 20_000) {
  if (!(await pageUntil(check, ms))) {
    const shown = await view.evaluate<string>(
      `(() => {
        const dialog = document.querySelector("dialog[open],[role=dialog],[role=alertdialog]");
        const popup = window.__stepUpPopup;
        let state = "no popup";
        try {
          state = popup ? (popup.closed ? "popup closed" : "popup at " + popup.location.href + ": " + popup.document.body.innerText.slice(0, 300)) : state;
        } catch (error) { state = "popup unreadable: " + error; }
        return "dialog: " + (dialog ? dialog.innerText.slice(0, 400) : "none") + " | " + state + " | page: " + (document.body ? document.body.innerText.slice(0, 300) : "");
      })()`,
    );
    throw new Error(`${what} never happened at ${view.url}\nshown: ${shown}`);
  }
}

/** Clicks the element `selector` names as a person would (a real input event, so a popup may open). */
async function click(selector: string) {
  await waitFor(
    `document.querySelector(${JSON.stringify(selector)})`,
    selector,
  );
  const at = await view.evaluate<{ x: number; y: number }>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await view.click(at.x, at.y);
}

/** Clicks the enabled button whose text is `name`, as a person would. */
async function clickButton(name: string) {
  const find = `(() => {
    for (const el of document.querySelectorAll("button")) {
      if (el.textContent.trim() !== ${JSON.stringify(name)} || el.disabled) continue;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  })()`;
  await waitFor(`${find} !== null`, `the button “${name}”`);
  const at = await view.evaluate<{ x: number; y: number }>(find);
  await view.click(at.x, at.y);
}

/** Fills a form of the page (`doc` an expression for its document) and submits it. */
function submitForm(doc: string, fields: Record<string, string>): string {
  return `(() => {
    const doc = ${doc};
    const values = ${JSON.stringify(fields)};
    for (const [name, value] of Object.entries(values)) {
      doc.querySelector('input[name="' + name + '"]').value = value;
    }
    // Submitted a task later, so this evaluation returns before the page navigates.
    setTimeout(() => doc.querySelector("form").requestSubmit(), 0);
    return true;
  })()`;
}

/** The popup the UI opened, as the opener's `window.open` handed it back. */
const POPUP = "window.__stepUpPopup";

/** A control-plane call made server-side, with `cookie`. */
async function call(
  method: string,
  path: string,
  cookie: string,
  body?: unknown,
) {
  const response = await app.fetch(`${origin}${SECURITY_API_BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      cookie,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

/** Signs the admin in server-side (password, then code): the session cookie. */
async function serverSignIn(): Promise<string> {
  const post = (action: string, fields: Record<string, string>, cookie = "") =>
    app.fetch(`${origin}${SIGN_IN_PATH}/${action}?returnTo=%2Fsecurity`, {
      method: "POST",
      headers: {
        origin,
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields).toString(),
    });
  const pairs = (response: Response) =>
    response.headers
      .getSetCookie()
      .filter((line) => !/max-age=0/i.test(line))
      .map((line) => line.split(";")[0]);
  const first = await post("submit", {
    email: ADMIN,
    password: OPERATOR_PASSWORD,
  });
  const half = pairs(first).join("; ");
  const second = await post(
    "totp",
    { code: totpCode(playgroundAuth.totpUri(ADMIN)) },
    half,
  );
  return pairs(second).join("; ");
}

/** Makes every session of the admin `minutes` older, as if signed in that long ago. */
async function age(minutes: number): Promise<void> {
  const context = await playgroundAuth.auth.$context;
  const userId = playgroundAuth.userId(ADMIN);
  for (const session of await context.internalAdapter.listSessions(userId)) {
    await context.internalAdapter.updateSession(session.token, {
      createdAt: new Date(session.createdAt.getTime() - minutes * 60_000),
    });
  }
}

beforeAll(async () => {
  if (chromePath === undefined) return;
  const port = await getPort();
  origin = `http://127.0.0.1:${port}`;
  playgroundAuth = createPlaygroundAuth({ origin });
  await playgroundAuth.seed();
  app = new BunHttpAdapter(0, { logger: () => {} });
  demoData = dataDir("step-up-e2e-");
  demo = await mountSecurityDemo(app, {
    intervalMs: 0,
    dataDir: demoData,
    auth: playgroundAuth,
  });
  playgroundAuth.mount(app);
  mountSignIn(app, SECURITY_UI_BASE, playgroundAuth);
  await app.listen(port, "127.0.0.1");
  profile = dataDir("step-up-chrome-");
  view = new Bun.WebView({
    backend: {
      type: "chrome",
      url: false,
      path: chromePath,
      argv: ["--use-gl=disabled"],
    },
    dataStore: { directory: profile },
    width: 1280,
    height: 900,
  });
}, 120_000);

// Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
afterAll(async () => {
  view?.close();
  await demo?.stop();
  await app?.close();
  await playgroundAuth?.stop();
  for (const dir of [profile, demoData]) {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

describe(`the security UI's step-up through the sign-in page${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`, () => {
  it.skipIf(chromePath === undefined)(
    "completes the change in a popup, and the main tab stays signed in throughout",
    async () => {
      // Signed in in the browser, through the page: password, then code.
      await view.navigate(
        `${origin}${SIGN_IN_PATH}?returnTo=${encodeURIComponent(`${SECURITY_UI_BASE}/bans`)}`,
      );
      await view.evaluate(
        submitForm("document", { email: ADMIN, password: OPERATOR_PASSWORD }),
      );
      await waitFor(
        `document.querySelector('input[name="code"]')`,
        "the code form",
      );
      await view.evaluate(
        submitForm("document", {
          code: totpCode(playgroundAuth.totpUri(ADMIN)),
        }),
      );
      await waitFor(
        `location.pathname === ${JSON.stringify(`${SECURITY_UI_BASE}/bans`)} && document.querySelector('[data-testid="bans"]')`,
        "the bans screen",
      );
      // Two bans to lift, made by a fresh session of the admin's own.
      const fresh = await serverSignIn();
      for (const ip of BANNED) {
        const made = await call("POST", "/bans", fresh, {
          scope: "global",
          ip,
          reason: "step-up e2e",
        });
        expect(made.status).toBe(201);
      }
      // Both found by the filter the screen uses, and in force.
      const before = await call(
        "GET",
        `/bans?active=true&search=${encodeURIComponent(FILTER)}`,
        fresh,
      );
      expect((before.body.items as unknown[]).length).toBe(2);
      // Every session ages past the step-up's five minutes.
      await age(6);
      await view.navigate(
        `${origin}${SECURITY_UI_BASE}/bans?search=${encodeURIComponent(FILTER)}`,
      );
      await waitFor(
        `document.querySelectorAll('[data-testid="ban-row"]').length === 2`,
        "the two bans",
      );
      // Keep the popup's handle, as the UI's own `window.open` call gets it.
      await view.evaluate(`(() => {
        const open = window.open;
        window.open = function (...args) {
          ${POPUP} = open.apply(window, args);
          return ${POPUP};
        };
        return true;
      })()`);
      await click('[data-testid="bulk-lift-open"]');
      await waitFor(
        `document.querySelector('[data-testid="bulk-lift-count"]')?.textContent.includes("2 active bans")`,
        "the dry-run count",
      );
      await clickButton("Lift 2 bans");
      // The step-up page opens in the popup: the password first.
      await waitFor(
        `${POPUP} && !${POPUP}.closed && ${POPUP}.document.readyState === "complete" && ${POPUP}.document.querySelector('input[name="password"]')`,
        "the step-up popup",
      );
      expect(await view.evaluate<string>(`${POPUP}.location.pathname`)).toBe(
        SIGN_IN_PATH,
      );
      await view.evaluate(
        submitForm(`${POPUP}.document`, {
          email: ADMIN,
          password: OPERATOR_PASSWORD,
        }),
      );
      await waitFor(
        `${POPUP}.document.readyState === "complete" && ${POPUP}.document.querySelector('input[name="code"]')`,
        "the popup's code form",
      );
      // Halfway: the main tab is still signed in, and still on its screen.
      const midway = await view.evaluate<number>(
        `fetch(${JSON.stringify(`${SECURITY_API_BASE}/operators/me`)}, { headers: { "x-bun-security-csrf": "1" } }).then((r) => r.status)`,
      );
      expect(midway).toBe(200);
      expect(await view.evaluate<string>("location.pathname")).toBe(
        `${SECURITY_UI_BASE}/bans`,
      );
      // The code: the popup tells the UI and closes, and the lift is retried.
      await view.evaluate(
        submitForm(`${POPUP}.document`, {
          code: totpCode(playgroundAuth.totpUri(ADMIN)),
        }),
      );
      await waitFor(
        `document.querySelector('[data-testid="bulk-lift-outcome"]')?.textContent.includes("Lifted 2 bans")`,
        "the lift's outcome",
      );
      expect(await view.evaluate<boolean>(`${POPUP}.closed`)).toBe(true);
      const after = await serverSignIn();
      const active = await call(
        "GET",
        `/bans?active=true&search=${encodeURIComponent(FILTER)}`,
        after,
      );
      expect(active.status).toBe(200);
      expect(active.body.items).toEqual([]);
    },
    120_000,
  );
});
