/**
 * The sign-in page behind @bunnery/security's defences, in headless Chrome:
 * a CAPTCHA rule after failed sign-ins, which the page solves by itself and
 * sends again; a rate limit, whose `429` counts down on the button; and
 * the sign-in that then lands on `afterSignIn`. Skips visibly without
 * Chrome.
 *
 * ```bash
 * bun 06-browser/defended-sign-in.ts
 * ```
 *
 * - **The CAPTCHA rule** answers a `403` problem naming the challenge. The
 *   page solves it (the proof-of-work challenge needs no option) and sends
 *   the request once more with its token in `x-captcha-response`. The rule
 *   counts failures by the account tried (`by: ["username"]`).
 * - **A `429`** counts down on the form's button from `Retry-After`.
 * - better-auth's sign-in routes are marked as logins with
 *   `authSignInProfiles()` of `@bunnery/auth/security`.
 */
import type { BunRequest } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import type { SecurityPolicy } from "@bunnery/security";
import { createSecurity } from "@bunnery/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, text, until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The sign-in page behind a CAPTCHA rule and a rate limit");

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase";
const WRONG = "That e-mail and password don't match.";

/** An app on port 0: better-auth, its pages, and @bunnery/security in front with `policy`. */
async function host(policy: SecurityPolicy) {
  const origin = { value: "" };
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  await app.listen(0, "127.0.0.1");
  origin.value = `http://127.0.0.1:${app.server!.port}`;
  const auth = betterAuth({
    baseURL: origin.value,
    secret: "examples-only-secret-change-me-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    emailAndPassword: { enabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
    logger: { disabled: true },
  });
  const signIn = authSignInProfiles(auth);
  const security = createSecurity<BunRequest>({
    policy,
    secret: "a-secret-for-the-example-of-32-bytes-or-more",
    logger: noopLogger,
    identify: async (req) => await signIn.identify(req),
    captcha: captchaProviders({
      pow: powChallenge({
        secret: "pow-secret-for-the-example-0123456789",
        maxNumber: 2_000,
      }),
    }),
  });
  await installSecurity(app, security, { logger: noopLogger });
  app.use(signIn.router);
  const ui = authUi({
    auth,
    basePath: "/auth",
    afterSignIn: "/app",
    dev: true,
    logger: noopLogger,
  });
  app.use(ui.basePath, ui.router);
  app.get("/app", (_req, res) =>
    res.type("html").send("<h1>Welcome to the app</h1>"),
  );
  mountAuth(app, auth);
  await auth.api.signUpEmail({
    body: { email: "ada@example.com", password: PASSWORD, name: "Ada" },
  });
  return { app, origin: origin.value };
}

const captchaSite = await host({
  internal: false,
  captcha: {
    rules: [
      {
        id: "sign-in-captcha",
        profile: "login",
        provider: "pow",
        // Counted by the account tried, not the address: a rule counted by
        // address bans every request from it (the page's own scripts
        // included) once it trips, which the page cannot answer.
        require: {
          afterFailures: 2,
          window: "15m",
          for: "15m",
          by: ["username"],
        },
      },
    ],
  },
});
const limitedSite = await host({
  internal: false,
  limits: [
    { id: "sign-in", limit: 1, window: "1m", key: ["ip"], profile: "login" },
  ],
});

const pageConsole: string[] = [];
const shutdown = async () => {
  await captchaSite.app.close();
  await limitedSite.app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/**
 * Records, in the page, each sign-in request it sends: the status it got
 * and the CAPTCHA headers it carried. Kept in `sessionStorage`, so the list
 * outlives the page's own navigation to `afterSignIn`.
 */
const RECORD_ATTEMPTS = `(() => {
  if (window.__recording) return;
  window.__recording = true;
  const send = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers);
    const response = await send(input, init);
    if (url.pathname.endsWith("/sign-in/email")) {
      const list = JSON.parse(sessionStorage.getItem("attempts") ?? "[]");
      list.push({
        status: response.status,
        token: headers.get("x-captcha-response") !== null,
        provider: headers.get("x-captcha-provider"),
      });
      sessionStorage.setItem("attempts", JSON.stringify(list));
    }
    return response;
  };
  return true;
})()`;

/** The sign-in requests the page has sent since the last `clearAttempts()`. */
async function attempts() {
  return JSON.parse(
    (await view.evaluate<string | null>(
      `sessionStorage.getItem("attempts")`,
    )) ?? "[]",
  ) as { status: number; token: boolean; provider: string | null }[];
}

/** Opens `url`'s sign-in page with the recorder installed and the list empty. */
async function openSignIn(url: string) {
  await view.navigate(url);
  await until(view, `document.querySelector('input[type="password"]')`);
  await view.evaluate(`sessionStorage.removeItem("attempts")`);
  await view.evaluate(RECORD_ATTEMPTS);
}

/**
 * Resolves true once the page is at `path`, false after 15 s. Polled from
 * here, not in the page: the page navigates away, which ends any promise
 * evaluated in it.
 */
async function landsOn(path: string): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const at = await view
      .evaluate<string>(`location.pathname`)
      .catch(() => undefined);
    if (at === path) return true;
    await Bun.sleep(100);
  }
  return false;
}

/** Fills the form on the page and presses "Sign in". */
async function signIn(password: string) {
  await fill(view, 'input[type="email"]', "ada@example.com");
  await fill(view, 'input[type="password"]', password);
  await press(view, "form", "Sign in");
}

try {
  /* ---------------------------------------------------------------- */
  step("Two wrong passwords, then the CAPTCHA rule asks");

  await openSignIn(`${captchaSite.origin}/auth/sign-in`);
  check("the sign-in form", true);
  for (let i = 1; i <= 2; i++) {
    await signIn("not the password");
    check(
      `wrong password ${i}: said in words`,
      await until(
        view,
        `document.body.textContent.includes(${JSON.stringify(WRONG)})`,
      ),
      await view.evaluate(`document.body.textContent.slice(0, 300)`),
    );
  }

  await view.evaluate(`sessionStorage.removeItem("attempts")`);
  await signIn(PASSWORD);
  check(
    "the right password, after the challenge, lands on afterSignIn",
    await landsOn("/app"),
    {
      at: await view.evaluate(`location.href`),
      page: await view.evaluate(`document.body.textContent.slice(0, 400)`),
      console: pageConsole.slice(-10),
    },
  );
  const sent = await attempts();
  show("the sign-in requests the page sent", sent);
  checkEqual(
    "first refused with 403 (the rule), then sent again with a token",
    sent.map((each) => each.status),
    [403, 200],
  );
  checkEqual(
    "the second carried x-captcha-response and x-captcha-provider pow",
    [sent[1]?.token, sent[1]?.provider],
    [true, "pow"],
  );
  checkEqual("Welcome", await text(view, "h1"), "Welcome to the app");

  /* ---------------------------------------------------------------- */
  step("A rate limit: the 429 counts down on the button");

  await openSignIn(`${limitedSite.origin}/auth/sign-in`);
  await signIn("not the password");
  await until(
    view,
    `document.body.textContent.includes(${JSON.stringify(WRONG)})`,
  );
  await signIn("not the password");
  check(
    "the button reads Wait N seconds, and is disabled",
    await until(
      view,
      `[...document.querySelectorAll("form button")].some((b) => /^Wait \\d+ seconds?$/.test(b.textContent.trim()) && b.disabled)`,
    ),
    await view.evaluate(
      `[...document.querySelectorAll("form button")].map((b) => b.textContent.trim())`,
    ),
  );
  const first = await view.evaluate<number>(
    `Number(/\\d+/.exec([...document.querySelectorAll("form button")].find((b) => b.textContent.startsWith("Wait")).textContent)[0])`,
  );
  await Bun.sleep(1_200);
  const later = await view.evaluate<number>(
    `Number(/\\d+/.exec([...document.querySelectorAll("form button")].find((b) => b.textContent.startsWith("Wait"))?.textContent ?? "0")[0])`,
  );
  check("and counts down", later < first, { first, later });
  checkEqual(
    "the server answered 401 then 429",
    (await attempts()).map((each) => each.status),
    [401, 429],
  );
} finally {
  view.close();
  await shutdown();
}

summary();
