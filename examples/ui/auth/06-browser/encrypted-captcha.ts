/**
 * The encrypted sign-in pages behind a CAPTCHA rule, in headless Chrome:
 * `authUi({ encryption })` over a better-auth behind `encryptedRoute()`, with
 * @bunnery/security's CAPTCHA rule in front. The page's retry with the
 * CAPTCHA's token is encrypted too, like every call before it. Skips visibly
 * without Chrome.
 *
 * ```bash
 * bun 06-browser/encrypted-captcha.ts
 * ```
 *
 * - **The order**: the `encryptedRoute()` is registered on better-auth's
 *   base path before `installSecurity()`, so the rule, counted by the
 *   account tried (`by: ["username"]`), reads the opened body. The token
 *   travels in `x-captcha-response`, a header, which stays readable to the
 *   defence.
 * - **The retry** after the rule's `403` carries the token and is encrypted:
 *   the password is in none of the bodies that crossed the wire.
 * - **Negative control**: with `installSecurity()` ahead of the
 *   `encryptedRoute()`, the rule reads only the encrypted body, finds no
 *   account to count, and never asks: the same third sign-in goes through
 *   with no `403`.
 */
import type { BunRequest, RouterHandler } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { createSecurity } from "@bunnery/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The encrypted sign-in pages behind a CAPTCHA rule");

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase, 9c41";
const EMAIL = "ada@example.com";
const WRONG = "That e-mail and password don't match.";
const SEALED_TYPE = "application/vnd.bunnery.encrypted";

/** One sign-in request as it reached the server, before anything opened it. */
interface Arrived {
  /** Whether its body was an encrypted message. */
  readonly sealed: boolean;
  /** Its body, as text. */
  readonly body: string;
  /** Whether it carried a CAPTCHA token. */
  readonly token: boolean;
  /** What the server answered. */
  status: number | null;
}

/**
 * An app on a port of its own: better-auth, the encrypted pages, and the
 * CAPTCHA rule installed after the `encryptedRoute()` (`openedFirst`) or
 * before it.
 */
async function host(openedFirst: boolean) {
  const { privateKey, publicKey } = generateEncryptionKeys();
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
    rateLimit: { enabled: false },
    advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
    logger: { disabled: true },
  });
  const signIn = authSignInProfiles(auth);
  const security = createSecurity<BunRequest>({
    policy: {
      internal: false,
      captcha: {
        rules: [
          {
            id: "sign-in-captcha",
            profile: "login",
            provider: "pow",
            require: {
              afterFailures: 2,
              window: "15m",
              for: "15m",
              by: ["username"],
            },
          },
        ],
      },
    },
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

  // Each sign-in as it arrived, before the encryptedRoute() opened it.
  const arrived: Arrived[] = [];
  const record: RouterHandler = async (req, res, next) => {
    await req.ready();
    if (!req.path.endsWith("/sign-in/email")) return next();
    const entry: Arrived = {
      sealed: (req.get("content-type") ?? "").startsWith(SEALED_TYPE),
      body: await req.webRequest().text(),
      token: req.get("x-captcha-response") !== null,
      status: null,
    };
    arrived.push(entry);
    res.addResponseTransform(
      {
        transform: (response) => {
          entry.status = response.status;
          return response;
        },
      },
      { errors: true },
    );
    next();
  };
  const sealed = encryptedRoute(createDecryptor({ keys: privateKey }), {
    replay: { store: memoryReplayStore() },
  });
  if (openedFirst) {
    app.use("/api/auth", record, sealed);
    await installSecurity(app, security, { logger: noopLogger });
  } else {
    await installSecurity(app, security, { logger: noopLogger });
    app.use("/api/auth", record, sealed);
  }
  app.use(signIn.router);
  mountAuth(app, auth, { warn: false });
  const ui = authUi({
    auth,
    basePath: "/auth",
    afterSignIn: "/app",
    encryption: { publicKeys: publicKey },
    dev: true,
    logger: noopLogger,
  });
  app.use(ui.basePath, ui.router);
  app.get("/app", (_req, res) =>
    res.type("html").send("<h1>Welcome to the app</h1>"),
  );
  await auth.api.signUpEmail({
    body: { email: EMAIL, password: PASSWORD, name: "Ada" },
  });
  return { app, origin, arrived };
}

const site = await host(true);
const wrongOrder = await host(false);
const pageConsole: string[] = [];
const shutdown = async () => {
  await site.app.close();
  await wrongOrder.app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Resolves true once the page is at `path`, false after 15 s (polled from here: the page navigates). */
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

/** Fills the form and presses "Sign in". */
async function signIn(password: string) {
  await fill(view, 'input[type="email"]', EMAIL);
  await fill(view, 'input[type="password"]', password);
  await press(view, "form", "Sign in");
}

/** Resolves true once `at` holds `count` answered sign-ins, false after 15 s. */
async function answered(at: Arrived[], count: number): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (at.length >= count && at.every((entry) => entry.status !== null))
      return true;
    await Bun.sleep(50);
  }
  return false;
}

/** Two wrong passwords on `on`'s page, each answered and said in words. */
async function twoWrong(on: { origin: string; arrived: Arrived[] }) {
  await view.navigate(`${on.origin}/auth/sign-in`);
  await until(view, `document.querySelector('input[type="password"]')`);
  for (let i = 1; i <= 2; i++) {
    const count = on.arrived.length + 1;
    await signIn("not the password");
    check(
      `wrong password ${i}: refused, and said in words`,
      (await answered(on.arrived, count)) &&
        (await until(
          view,
          `document.body.textContent.includes(${JSON.stringify(WRONG)})`,
        )),
      await view.evaluate(`document.body.textContent.slice(0, 300)`),
    );
  }
}

try {
  /* ---------------------------------------------------------------- */
  step("Two wrong passwords, then the rule asks, and the retry is sealed");

  await twoWrong(site);
  const before = site.arrived.length;
  await signIn(PASSWORD);
  check(
    "the right password, after the challenge, lands on afterSignIn",
    await landsOn("/app"),
    {
      page: await view.evaluate(`document.body.textContent.slice(0, 300)`),
      console: pageConsole.slice(-8),
    },
  );
  const last = site.arrived.slice(before);
  show(
    "the last sign-in's requests",
    last.map(({ sealed, token, status }) => ({ sealed, token, status })),
  );
  checkEqual(
    "refused 403 by the rule, then sent again with its token",
    last.map((entry) => [entry.status, entry.token]),
    [
      [403, false],
      [200, true],
    ],
  );
  check(
    "both encrypted",
    last.every((entry) => entry.sealed),
    last,
  );
  check(
    "and the password in no body that crossed the wire",
    site.arrived.every((entry) => !entry.body.includes(PASSWORD)),
  );

  /* ---------------------------------------------------------------- */
  step("Negative control: installSecurity() ahead of the encryptedRoute()");

  await twoWrong(wrongOrder);
  const from = wrongOrder.arrived.length;
  await signIn(PASSWORD);
  check("the sign-in lands on afterSignIn", await landsOn("/app"));
  const straight = wrongOrder.arrived.slice(from);
  show(
    "its requests",
    straight.map(({ sealed, token, status }) => ({ sealed, token, status })),
  );
  checkEqual(
    "the rule found no account to count, and never asked",
    straight.map((entry) => [entry.status, entry.token]),
    [[200, false]],
  );
} finally {
  view.close();
  await shutdown();
}

summary();
