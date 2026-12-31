/**
 * "Confirm it's you" as a popup: `ui.links.confirm` named as a step-up's
 * `challenge` (`sessionStepUp(auth, { challenge: ui.links.confirm })` of
 * `@bunnery/auth/security`), opened by the window a change was refused in,
 * then telling that window. And the two cases it cannot confirm: pages
 * without `stepUp`, and an account with no password. Driven in headless
 * Chrome; skips visibly without one.
 *
 * ```bash
 * bun 06-browser/confirm-popup.ts
 * ```
 *
 * - **The challenge.** A guarded change on @bunnery/security's control plane,
 *   on a session older than `maxAge`, is refused `401 step_up_required` with
 *   `stepUpUrl` the sign-in pages' `/auth/confirm`.
 * - **The popup.** Opened without `returnTo`, the page asks for the
 *   password over @bunnery/auth's `stepUpHandler()`, posts
 *   `{ type: "bun-security:step-up", ok: true }` to its opener at its own
 *   origin, and closes. The change then goes through.
 * - **Without `stepUp`** (the negative control) the popup cannot confirm:
 *   it says to close it and sign in again in the main window, and posts
 *   `ok: false`.
 * - **An account with no password** (a social sign-in, say) cannot be
 *   checked by the handler: in the popup it says so and posts `ok: false`;
 *   in place it offers "Sign in again".
 */
import { generateKeyPairSync } from "node:crypto";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@bunnery/auth";
import {
  authOperator,
  sessionStepUp,
  stepUpHandler,
} from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("\"Confirm it's you\" as a step-up's popup");

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase";
const EMAIL = "jane@example.com";

const app = new BunHttpAdapter(0, { logger: noopLogger });
await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${app.server!.port}`;

/** better-auth's tables, kept here so the example can age a session and drop a password. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};
const auth = betterAuth({
  baseURL: origin,
  secret: "examples-only-secret-change-me-0123456789",
  database: memoryAdapter(db),
  emailAndPassword: { enabled: true },
  rateLimit: { enabled: false },
  advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  logger: { disabled: true },
});
const handler = stepUpHandler(auth, {
  clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
});
app.use(handler.basePath, handler.router);
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/opener",
  stepUp: { endpoint: handler.basePath },
  dev: true,
  logger: noopLogger,
});
// The same pages without stepUp: the negative control.
const plain = authUi({
  auth,
  basePath: "/plain-auth",
  afterSignIn: "/opener",
  dev: true,
  logger: noopLogger,
});
app.use(ui.basePath, ui.router);
app.use(plain.basePath, plain.router);
mountAuth(app, auth);

const jane = await auth.api.signUpEmail({
  body: { email: EMAIL, password: PASSWORD, name: "Jane Doe" },
});

const api = createSecurityApi({
  store: memoryStore(),
  authenticate: authOperator(auth),
  owners: [jane.user.id],
  stepUp: sessionStepUp(auth, {
    maxAge: "10m",
    challenge: ui.links.confirm,
  }),
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  basePath: "/admin/security-api",
  logger: noopLogger,
});
app.use(api.basePath, api.router);

// The window a change is made from: it opens the popup on a real click, as
// a browser lets only a click open one, and keeps what it is told.
app.get("/opener", (_req, res) =>
  res.type("html")
    .send(`<!doctype html><html lang="en"><head><title>Admin</title></head>
<body><main><h1>Admin</h1><button id="open" type="button">Open</button></main><script>
window.__got = [];
addEventListener("message", (event) => window.__got.push({ origin: event.origin, data: event.data }));
document.getElementById("open").addEventListener("click", () => {
  window.__popup = window.open(window.__target, "confirm", "popup,width=480,height=640");
});
</script></body></html>`),
);

/** Makes every session look `minutes` old. */
function ageSessions(minutes: number): void {
  for (const session of db.session ?? []) {
    const created = session.createdAt;
    const at = created instanceof Date ? created.getTime() : Date.now();
    session.createdAt = new Date(at - minutes * 60_000);
  }
}

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Page-side: publishes the global policy from the opener, as the security UI would; the status and body. */
const PUBLISH = `(async () => {
  const headers = { "content-type": "application/json", "x-bun-security-csrf": "1" };
  const base = ${JSON.stringify(api.basePath)};
  await fetch(base + "/policies/global/draft", { method: "PUT", headers, body: JSON.stringify({ policy: {}, revision: null }) });
  const response = await fetch(base + "/policies/global/publish", { method: "POST", headers, body: JSON.stringify({ expectedHead: null }) });
  return { status: response.status, body: await response.json() };
})()`;

/** Page-side, in the opener: whether the popup's document holds `selector`. */
const popupHas = (selector: string) => `(() => {
  const popup = window.__popup;
  if (!popup || popup.closed) return false;
  try { return !!popup.document.querySelector(${JSON.stringify(selector)}); } catch { return false; }
})()`;

/** Page-side, in the opener: whether the popup's page says `words`. */
const popupSays = (words: string) => `(() => {
  try { return window.__popup.document.body.textContent.includes(${JSON.stringify(words)}); } catch { return false; }
})()`;

/**
 * Resolves true once the page is at `path` (and `search`, when given),
 * false after 15 s. Polled from here, not in the page: the page navigates,
 * which ends any promise evaluated in it.
 */
async function landsOn(path: string, search?: string): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const at = await view
      .evaluate<string>(`location.pathname + "|" + location.search`)
      .catch(() => undefined);
    if (at !== undefined) {
      const [pathname, query] = at.split("|");
      if (pathname === path && (search === undefined || query === search))
        return true;
    }
    await Bun.sleep(100);
  }
  return false;
}

/** Opens `target` as the popup from the opener, with a real click. */
async function openPopup(target: string): Promise<void> {
  await view.navigate(`${origin}/opener`);
  await view.evaluate(`window.__target = ${JSON.stringify(target)}`);
  await view.click("#open");
}

try {
  /* ---------------------------------------------------------------- */
  step("Sign in, then let the session grow older than maxAge");

  await view.navigate(`${origin}/auth/sign-in`);
  await until(view, `document.querySelector('input[type="password"]')`);
  await fill(view, 'input[type="email"]', EMAIL);
  await fill(view, 'input[type="password"]', PASSWORD);
  await press(view, "form", "Sign in");
  check(
    "signed in",
    await landsOn("/opener"),
    await view.evaluate(`location.href`),
  );
  ageSessions(11);

  /* ---------------------------------------------------------------- */
  step("The change is refused: step_up_required, naming /auth/confirm");

  const refused = await view.evaluate<{
    status: number;
    body: { code?: string; stepUpUrl?: string };
  }>(PUBLISH);
  show("publish on the aged session", refused);
  checkEqual("401", refused.status, 401);
  checkEqual("step_up_required", refused.body.code, "step_up_required");
  checkEqual(
    "the challenge is ui.links.confirm",
    refused.body.stepUpUrl,
    ui.links.confirm,
  );
  checkEqual("which is /auth/confirm", ui.links.confirm, "/auth/confirm");

  /* ---------------------------------------------------------------- */
  step("The popup confirms, tells its opener, and closes");

  await openPopup(refused.body.stepUpUrl!);
  check(
    "the popup asks for the password",
    await until(view, popupHas('[data-testid="step-up-password"]')),
    pageConsole.slice(-5),
  );
  check(
    "naming who is signed in",
    await until(view, popupSays(`Signed in as ${EMAIL}.`)),
  );
  await view.evaluate(`(() => {
    const popup = window.__popup;
    const input = popup.document.querySelector('[data-testid="step-up-password"]');
    Object.getOwnPropertyDescriptor(popup.HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(PASSWORD)});
    input.dispatchEvent(new popup.Event("input", { bubbles: true }));
    [...popup.document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Continue").click();
  })()`);
  check(
    "the opener is told, and the popup closes",
    await until(view, `window.__got.length === 1 && window.__popup.closed`),
    await view.evaluate(`window.__got`),
  );
  checkEqual(
    "ok: true, from the page's own origin",
    await view.evaluate(`window.__got`),
    [{ origin, data: { type: "bun-security:step-up", ok: true } }],
  );
  const published = await view.evaluate<{ status: number }>(PUBLISH);
  checkEqual("the change now goes through", published.status, 200);

  /* ---------------------------------------------------------------- */
  step("Negative control: the pages without stepUp cannot confirm");

  await openPopup(plain.links.confirm);
  check(
    "it says to sign in again in the main window",
    await until(
      view,
      popupSays(
        "This can't be confirmed here. Close this window and sign in again in the main window.",
      ),
    ),
  );
  check(
    "and asks no password",
    !(await view.evaluate<boolean>(
      popupHas('[data-testid="step-up-password"]'),
    )),
  );
  checkEqual("ok: false", await view.evaluate(`window.__got`), [
    { origin, data: { type: "bun-security:step-up", ok: false } },
  ]);

  /* ---------------------------------------------------------------- */
  step("An account with no password: in the popup, and in place");

  // As if Jane signed in with a provider: her session stays, her password goes.
  db.account = (db.account ?? []).filter(
    (account) => account.providerId !== "credential",
  );
  await openPopup(ui.links.confirm);
  check(
    "the popup says this account signs in without a password",
    await until(
      view,
      popupSays(
        "This account signs in without a password, so it can't be confirmed here. Close this window and sign in again in the main window.",
      ),
    ),
  );
  checkEqual("ok: false", await view.evaluate(`window.__got`), [
    { origin, data: { type: "bun-security:step-up", ok: false } },
  ]);

  await view.navigate(`${origin}/auth/confirm?returnTo=%2Fopener`);
  check(
    "in place: it says so",
    await until(
      view,
      `document.body.textContent.includes("This account signs in without a password, so it can't be confirmed here. Sign in again to go on.")`,
    ),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );
  check(
    'and offers "Sign in again"',
    await until(
      view,
      `[...document.querySelectorAll('[data-testid="confirm"] button')].some((b) => b.textContent.trim() === "Sign in again")`,
    ),
  );
  await press(view, '[data-testid="confirm"]', "Sign in again");
  check(
    "which signs out and opens the sign-in page with the way back",
    await landsOn("/auth/sign-in", "?returnTo=%2Fopener"),
    await view.evaluate(`location.href`),
  );
} finally {
  view.close();
  await shutdown();
}

summary();
