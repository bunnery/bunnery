/**
 * "Confirm it's you" (`/auth/confirm`) in headless Chrome: a session older
 * than better-auth's `session.freshAge` may not list the devices signed in,
 * so the sessions page links to `/confirm`, which asks for the password
 * over @bunnery/auth's `stepUpHandler` and comes back with a fresh session.
 * Skips visibly without Chrome.
 *
 * ```bash
 * bun 06-browser/confirm.ts
 * ```
 *
 * - **With `authUi({ stepUp: { endpoint } })`**, the link reads "Confirm
 *   it's you" and opens `/auth/confirm?returnTo=/auth/account/sessions`; the
 *   right password goes back there, now listing this device. A wrong one
 *   stays on the page, saying so.
 * - **The control**: the same app without `stepUp`. The link reads "Sign
 *   in again" and opens the sign-in page, so the step-up handler is what
 *   changed the page.
 */
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@bunnery/auth";
import { stepUpHandler } from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title('"Confirm it\'s you" for a session too old to list the devices');

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase";
/** better-auth's `session.freshAge`, in seconds: short, so the example need not wait a day. */
const FRESH_AGE = 6;

/** An app on port 0: better-auth, its pages, and the step-up handler when `withStepUp`. */
async function host(withStepUp: boolean) {
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  await app.listen(0, "127.0.0.1");
  const origin = `http://127.0.0.1:${app.server!.port}`;
  const auth = betterAuth({
    baseURL: origin,
    secret: "examples-only-secret-change-me-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    emailAndPassword: { enabled: true },
    session: { freshAge: FRESH_AGE },
    rateLimit: { enabled: false },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    logger: { disabled: true },
  });
  const handler = stepUpHandler(auth, {
    clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
  });
  if (withStepUp) app.use(handler.basePath, handler.router);
  const ui = authUi({
    auth,
    basePath: "/auth",
    afterSignIn: "/auth/account",
    ...(withStepUp ? { stepUp: { endpoint: handler.basePath } } : {}),
    dev: true,
    logger: noopLogger,
  });
  app.use(ui.basePath, ui.router);
  mountAuth(app, auth);
  await auth.api.signUpEmail({
    body: { email: "jane@example.com", password: PASSWORD, name: "Jane Doe" },
  });
  return { app, origin };
}

const withStepUp = await host(true);
const without = await host(false);
const pageConsole: string[] = [];
const shutdown = async () => {
  await withStepUp.app.close();
  await without.app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Resolves true once the page is at `path` (and `search`, when given), false after 15 s. */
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

/** Whether the page says `words`, within 15 s. */
function says(words: string): Promise<boolean> {
  return until(
    view,
    `document.body.textContent.includes(${JSON.stringify(words)})`,
  );
}

/** Signs in on `origin`'s sign-in page, then lets the session grow older than `freshAge`. */
async function signInAndWait(origin: string) {
  await view.navigate(`${origin}/auth/sign-in`);
  await until(view, `document.querySelector('input[type="password"]')`);
  await fill(view, 'input[type="email"]', "jane@example.com");
  await fill(view, 'input[type="password"]', PASSWORD);
  await press(view, "form", "Sign in");
  check("signed in, on the account page", await landsOn("/auth/account"));
  await Bun.sleep((FRESH_AGE + 1) * 1_000);
}

/** The link the sessions page offers, as `{ text, href }`. */
async function freshLink() {
  await until(
    view,
    `[...document.querySelectorAll("a")].some((a) => /Confirm it's you|Sign in again/.test(a.textContent))`,
  );
  return await view.evaluate<{ text: string; href: string }>(`(() => {
    const a = [...document.querySelectorAll("a")].find((a) => /Confirm it's you|Sign in again/.test(a.textContent));
    return { text: a.textContent.trim(), href: a.getAttribute("href") };
  })()`);
}

try {
  /* ---------------------------------------------------------------- */
  step("With a step-up handler: confirm it's you, and come back");

  await signInAndWait(withStepUp.origin);
  await view.navigate(`${withStepUp.origin}/auth/account/sessions`);
  check(
    "the sessions page says a recent sign-in is needed",
    await says("Seeing the devices signed in needs a recent sign-in."),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );
  const link = await freshLink();
  show("the link", link);
  checkEqual("it reads Confirm it's you", link.text, "Confirm it's you");
  checkEqual(
    "and opens /confirm with the way back",
    link.href,
    "/auth/confirm?returnTo=%2Fauth%2Faccount%2Fsessions",
  );

  await view.evaluate(
    `[...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Confirm it's you").click()`,
  );
  check(
    "the confirm page asks for the password",
    await until(view, `document.querySelector('input[type="password"]')`),
  );
  check(
    "naming who is signed in",
    await says("Signed in as jane@example.com."),
  );

  await fill(view, 'input[type="password"]', "not the password");
  await press(view, "form", "Continue");
  check(
    "a wrong password stays on the page, saying so",
    await says("That password isn't right. Try again."),
  );
  check(
    "still on /confirm",
    await landsOn("/auth/confirm", "?returnTo=%2Fauth%2Faccount%2Fsessions"),
  );

  await fill(view, 'input[type="password"]', PASSWORD);
  await press(view, "form", "Continue");
  check(
    "the right one goes back to the sessions page",
    await landsOn("/auth/account/sessions"),
    {
      at: await view.evaluate(`location.href`),
      console: pageConsole.slice(-10),
    },
  );
  check(
    "which now lists this device",
    await says("This device"),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );

  /* ---------------------------------------------------------------- */
  step("The control: no step-up handler, so sign in again");

  await signInAndWait(without.origin);
  await view.navigate(`${without.origin}/auth/account/sessions`);
  const plain = await freshLink();
  show("the link", plain);
  checkEqual("it reads Sign in again", plain.text, "Sign in again");
  checkEqual(
    "and opens the sign-in page with the way back",
    plain.href,
    "/auth/sign-in?returnTo=%2Fauth%2Faccount%2Fsessions",
  );
  check(
    "no confirm link without the handler",
    !(await view.evaluate<boolean>(
      `[...document.querySelectorAll("a")].some((a) => a.textContent.includes("Confirm it's you"))`,
    )),
  );
} finally {
  view.close();
  await shutdown();
}

summary();
