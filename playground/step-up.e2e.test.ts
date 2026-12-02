/**
 * The security UI's step-up, end to end in headless Chrome (`Bun.WebView`),
 * as the playground wires it: the UI's own step-up page in a real popup,
 * over bun-auth's `stepUpHandler` (`security.ts`). The admin is signed in
 * with a password and a TOTP code, the session ages past
 * `STEP_UP_MAX_AGE`, and a bulk lift of two bans asks for a step-up. The
 * popup opens on `/security/step-up` (`ui.stepUpUrl`), the password goes
 * in, then the code, and the lift is retried and done.
 *
 * What it guards: the main tab stays signed in all the way through, and
 * the session the code makes is the one the retried change runs on. Two
 * negative controls, each a cookie rule of the handler switched off through
 * its `@internal` seams (`createStepUpHandler`, planted ahead of the
 * demo's handler at the same path):
 *
 * - **the session's cookies forwarded at the password step**: better-auth
 *   expires them there, so the main tab is signed out halfway (its read in
 *   the middle a `401`);
 * - **the session's cookies sent at the code step**: better-auth then
 *   checks the code against the old session and makes no new one, so the
 *   retried lift is still refused and never lands.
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
import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";
import { BunHttpAdapter, getPort } from "@kingsleyweb/bun-common";
import { afterEach, describe, expect, it } from "bun:test";
import type { StepUpHandlerInternals } from "@kingsleyweb/bun-auth/lib/security/stepUpHandler";
import { createStepUpHandler } from "@kingsleyweb/bun-auth/lib/security/stepUpHandler";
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

/** Where `security.ts` mounts the step-up handler (bun-auth's default). */
const STEP_UP_ROUTES = "/api/auth-step-up";

let app: BunHttpAdapter | undefined;
let demo: SecurityDemo | undefined;
let playgroundAuth: PlaygroundAuth;
let origin: string;
let view: Bun.WebView | undefined;
let profile: string | undefined;
let demoData: string | undefined;

/** The browser of the current test. */
function browser(): Bun.WebView {
  if (view === undefined) throw new Error("no browser: start() first");
  return view;
}

/** The adapter of the current test. */
function host(): BunHttpAdapter {
  if (app === undefined) throw new Error("no host: start() first");
  return app;
}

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
        await browser().evaluate<boolean>(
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
    const shown = await browser().evaluate<string>(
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
    throw new Error(
      `${what} never happened at ${browser().url}\nshown: ${shown}`,
    );
  }
}

/** Clicks the element `selector` names as a person would (a real input event, so a popup may open). */
async function click(selector: string) {
  await waitFor(
    `document.querySelector(${JSON.stringify(selector)})`,
    selector,
  );
  const at = await browser().evaluate<{ x: number; y: number }>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await browser().click(at.x, at.y);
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
  const at = await browser().evaluate<{ x: number; y: number }>(find);
  await browser().click(at.x, at.y);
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
  const response = await host().fetch(`${origin}${SECURITY_API_BASE}${path}`, {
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
    host().fetch(`${origin}${SIGN_IN_PATH}/${action}?returnTo=%2Fsecurity`, {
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

/**
 * A playground host as `index.ts` wires the security demo, listening, and a
 * fresh Chrome profile. With `planted`, the step-up routes are answered by
 * bun-auth's handler with those seams on, mounted ahead of the demo's own
 * at the same path, so it answers first.
 */
async function start(planted?: StepUpHandlerInternals): Promise<void> {
  const port = await getPort();
  origin = `http://127.0.0.1:${port}`;
  playgroundAuth = createPlaygroundAuth({ origin });
  await playgroundAuth.seed();
  app = new BunHttpAdapter(0, { logger: () => {} });
  if (planted !== undefined) {
    const shadow = createStepUpHandler(
      playgroundAuth.auth,
      { clientIpHeader: DEFAULT_CLIENT_IP_HEADER },
      planted,
    );
    expect(shadow.basePath).toBe(STEP_UP_ROUTES);
    app.use(shadow.basePath, shadow.router);
  }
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
}

// Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
afterEach(async () => {
  view?.close();
  await demo?.stop();
  await app?.close();
  await playgroundAuth?.stop();
  for (const dir of [profile, demoData]) {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
  view = undefined;
  demo = undefined;
  app = undefined;
  profile = undefined;
  demoData = undefined;
}, 30_000);

/** Page-side, in the opener: types `value` into the popup's `selector`, as React sees typing. */
function popupFill(selector: string, value: string): string {
  return `(() => {
    const popup = ${POPUP};
    const input = popup.document.querySelector(${JSON.stringify(selector)});
    const set = Object.getOwnPropertyDescriptor(popup.HTMLInputElement.prototype, "value").set;
    set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new popup.Event("input", { bubbles: true }));
    return true;
  })()`;
}

/** Page-side, in the opener: clicks the popup's enabled button named `name`, once it has one. */
function popupButton(name: string): string {
  return `(() => {
    const button = [...${POPUP}.document.querySelectorAll("button")]
      .find((el) => el.textContent.trim() === ${JSON.stringify(name)} && !el.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`;
}

/** What one step-up showed, from the main tab and the server. */
interface StepUpRun {
  /** The status of the main tab's read while the popup asks for the code. */
  midway: number;
  /** The main tab's path at that moment. */
  midwayPath: string;
  /** Whether the lift's outcome said both bans were lifted. */
  lifted: boolean;
  /** Whether the popup had closed by then. */
  popupClosed: boolean;
  /** The bans still active afterwards. */
  active: unknown[];
}

/**
 * Signs the admin in in the browser, bans two addresses, ages the session
 * and lifts the bans: the step-up popup's password, then its code. Waits
 * up to `liftMs` for the lift to land. With `stopMidway`, ends once the
 * popup asks for the code, after the main tab's read.
 */
async function runStepUp(
  liftMs: number,
  stopMidway = false,
): Promise<StepUpRun> {
  // Signed in in the browser, through the sign-in page: password, then code.
  await browser().navigate(
    `${origin}${SIGN_IN_PATH}?returnTo=${encodeURIComponent(`${SECURITY_UI_BASE}/bans`)}`,
  );
  await browser().evaluate(
    submitForm("document", { email: ADMIN, password: OPERATOR_PASSWORD }),
  );
  await waitFor(
    `document.querySelector('input[name="code"]')`,
    "the code form",
  );
  await browser().evaluate(
    submitForm("document", { code: totpCode(playgroundAuth.totpUri(ADMIN)) }),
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
  // Every session ages past the step-up's five minutes.
  await age(6);
  await browser().navigate(
    `${origin}${SECURITY_UI_BASE}/bans?search=${encodeURIComponent(FILTER)}`,
  );
  await waitFor(
    `document.querySelectorAll('[data-testid="ban-row"]').length === 2`,
    "the two bans",
  );
  // Keep the popup's handle, as the UI's own `window.open` call gets it.
  await browser().evaluate(`(() => {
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
  // The UI's step-up page opens in the popup: the password first.
  await waitFor(
    `${POPUP} && !${POPUP}.closed && ${POPUP}.document.querySelector('[data-testid="step-up-password"]')`,
    "the step-up popup",
  );
  expect(await browser().evaluate<string>(`${POPUP}.location.pathname`)).toBe(
    `${SECURITY_UI_BASE}/step-up`,
  );
  await browser().evaluate(
    popupFill('[data-testid="step-up-password"]', OPERATOR_PASSWORD),
  );
  await waitFor(popupButton("Continue"), "the popup's Continue");
  await waitFor(
    `${POPUP}.document.querySelector('[data-testid="step-up-code"]')`,
    "the popup's code form",
  );
  // Halfway: is the main tab still signed in, and still on its screen?
  const midway = await browser().evaluate<number>(
    `fetch(${JSON.stringify(`${SECURITY_API_BASE}/operators/me`)}, { headers: { "x-bun-security-csrf": "1" } }).then((r) => r.status)`,
  );
  const midwayPath = await browser().evaluate<string>("location.pathname");
  if (stopMidway) {
    return {
      midway,
      midwayPath,
      lifted: false,
      popupClosed: false,
      active: [],
    };
  }
  // The code: the popup tells the UI and closes, and the lift is retried.
  await browser().evaluate(
    popupFill(
      '[data-testid="step-up-code"]',
      totpCode(playgroundAuth.totpUri(ADMIN)),
    ),
  );
  await waitFor(popupButton("Confirm"), "the popup's Confirm");
  const lifted = await pageUntil(
    `document.querySelector('[data-testid="bulk-lift-outcome"]')?.textContent.includes("Lifted 2 bans")`,
    liftMs,
  );
  const popupClosed = await browser().evaluate<boolean>(
    `!${POPUP} || ${POPUP}.closed`,
  );
  const after = await serverSignIn();
  const left = await call(
    "GET",
    `/bans?active=true&search=${encodeURIComponent(FILTER)}`,
    after,
  );
  expect(left.status).toBe(200);
  return {
    midway,
    midwayPath,
    lifted,
    popupClosed,
    active: left.body.items as unknown[],
  };
}

describe(`the security UI's step-up page over stepUpHandler${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`, () => {
  it.skipIf(chromePath === undefined)(
    "completes the change in a popup, and the main tab stays signed in throughout",
    async () => {
      await start();
      const run = await runStepUp(20_000);
      expect(run.midway).toBe(200);
      expect(run.midwayPath).toBe(`${SECURITY_UI_BASE}/bans`);
      expect(run.lifted).toBe(true);
      expect(run.popupClosed).toBe(true);
      expect(run.active).toEqual([]);
    },
    120_000,
  );

  it.skipIf(chromePath === undefined)(
    "negative control: the session's cookies forwarded at the password step sign the main tab out halfway",
    async () => {
      await start({ forwardSessionCookies: true });
      const run = await runStepUp(0, true);
      expect(run.midway).toBe(401);
    },
    120_000,
  );

  it.skipIf(chromePath === undefined)(
    "negative control: the session's cookies sent at the code step make no new session, and the lift never lands",
    async () => {
      await start({ sendSessionCookies: true });
      const run = await runStepUp(8000);
      expect(run.midway).toBe(200);
      expect(run.lifted).toBe(false);
      expect(run.active).toHaveLength(2);
    },
    120_000,
  );
});
