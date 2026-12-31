/**
 * `authUi()`'s options as an app sets them, each asserted against what the
 * pages are served: where they sit beside better-auth, where they call it,
 * the return address and where sign-in and sign-out go, hidden pages,
 * "Trust this device", a CAPTCHA, the language, the hand-off to another
 * UI's `unauthorized`, `authUiLinks()`, and `@bunnery/ui/auth/browser`'s
 * helpers. No browser: `06-browser/` draws the pages in Chrome.
 *
 * ```bash
 * bun 05-options/options.ts
 * ```
 *
 * - The pages may not sit at or under better-auth's base path; better-auth's
 *   may sit under theirs.
 * - `authBase` on another origin joins the CSP's `connect-src`.
 * - `<basePath>/config.json` is what the pages read (`Cache-Control:
 *   no-store`), and the router answers only `GET` and `HEAD`.
 * - better-auth's `captcha()` plugin with Turnstile adds Turnstile's hosts
 *   to the CSP; without a site key, or with a provider the pages cannot
 *   draw, `authUi()` warns at start-up.
 * - `stepUp: { endpoint }` puts the step-up handler's path in config.json
 *   (`null` without it), for "Confirm it's you"; an endpoint that is a URL,
 *   or sits under the pages' or better-auth's base path, is refused, and so
 *   is `stepUp` with `authBase` on another origin.
 * - `encryption: { publicKeys, audience }` reaches config.json; a key in the
 *   wrong format, or an empty audience, is a `ConfigError`.
 */
import { mountAuth } from "@bunnery/auth";
import {
  BunHttpAdapter,
  BunRouter,
  createTestLogger,
  noopLogger,
} from "@bunnery/common";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { authUi, authUiLinks } from "@bunnery/ui/auth";
import type { AuthUiConfig } from "@bunnery/ui/auth/browser";
import { isAuthUiDescription, safeReturnTo } from "@bunnery/ui/auth/browser";
import { jobsUi } from "@bunnery/ui/jobs";
import { betterAuth } from "better-auth";
import type { BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { captcha, twoFactor } from "better-auth/plugins";
import {
  check,
  checkEqual,
  checkRejects,
  summary,
} from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { cspDirectives, parseShell } from "../../jobs/shared/shell";

title("authUi()'s options");

const ORIGIN = "http://localhost:3000";
const CONFIG = { name: "ConfigError" } as const;

/** A better-auth instance on memory, with `extra` options. */
function instance(extra: Partial<BetterAuthOptions> = {}) {
  return betterAuth({
    baseURL: ORIGIN,
    secret: "examples-only-secret-change-me-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      twoFactor: [],
    }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async () => {},
    },
    logger: { disabled: true },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
    ...extra,
  });
}

/** `ui`'s router beside better-auth, and what `<basePath>/config.json` says. */
async function served(ui: ReturnType<typeof authUi>, auth = instance()) {
  const app = new BunRouter();
  app.use(ui.basePath, ui.router);
  mountAuth(app, auth);
  const response = await app.fetch(`${ORIGIN}${ui.basePath}/config.json`);
  return { app, response, config: (await response.json()) as AuthUiConfig };
}

/* ------------------------------------------------------------------ */
step("basePath beside better-auth's, never under it");

const auth = instance();
await checkRejects(
  "at better-auth's own /api/auth",
  () => authUi({ auth, basePath: "/api/auth", logger: noopLogger }),
  { ...CONFIG, message: /basePath/ },
);
await checkRejects(
  "under it",
  () => authUi({ auth, basePath: "/api/auth/pages", logger: noopLogger }),
  { ...CONFIG, message: /basePath/ },
);
const nested = instance({ basePath: "/auth/api" });
const outer = authUi({ auth: nested, basePath: "/auth", logger: noopLogger });
const outerApp = new BunRouter();
outerApp.use(outer.basePath, outer.router);
mountAuth(outerApp, nested);
checkEqual(
  "better-auth under the pages: its routes still answer",
  (await outerApp.fetch(`${ORIGIN}/auth/api/ok`)).status,
  200,
);
checkEqual(
  "and the pages answer theirs",
  (await outerApp.fetch(`${ORIGIN}/auth/sign-in`)).status,
  200,
);

/* ------------------------------------------------------------------ */
step("The return address, and where sign-in and sign-out go");

const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/app",
  afterSignOut: "/goodbye",
  returnParam: "next",
  returnOrigins: ["https://admin.example.com"],
  pages: { signUp: false },
  twoFactor: { trustDevice: true },
  logger: noopLogger,
});
const { app, response, config } = await served(ui, auth);
checkEqual(
  "config.json: Cache-Control no-store",
  response.headers.get("cache-control"),
  "no-store",
);
show("config.json's return settings", {
  afterSignIn: config.afterSignIn,
  afterSignOut: config.afterSignOut,
  returnParam: config.returnParam,
  returnOrigins: config.returnOrigins,
});
checkEqual("afterSignIn", config.afterSignIn, "/app");
checkEqual("afterSignOut", config.afterSignOut, "/goodbye");
checkEqual("returnParam", config.returnParam, "next");
checkEqual("returnOrigins", config.returnOrigins, [
  "https://admin.example.com",
]);
checkEqual("pages.signUp hidden", config.pages.signUp, false);
checkEqual("twoFactor.trustDevice", config.twoFactor.trustDevice, true);
check(
  "the description is one the pages can read",
  isAuthUiDescription(config.description),
);
checkEqual(
  "a description from another version is not",
  isAuthUiDescription({ ...config.description, version: 2 }),
  false,
);
checkEqual(
  "ui.description is the same reading",
  (await ui.description).authBase,
  config.description.authBase,
);
checkEqual(
  "the router answers GET and HEAD only: a POST is not its",
  (await app.fetch(`${ORIGIN}/auth/sign-in`, { method: "POST" })).status,
  404,
);
await checkRejects(
  "afterSignIn on another origin",
  () =>
    authUi({ auth, afterSignIn: "https://evil.example/", logger: noopLogger }),
  CONFIG,
);

/* ------------------------------------------------------------------ */
step("safeReturnTo(): what the pages keep, and what they refuse");

const rules = {
  origin: ORIGIN,
  basePath: "/auth",
  returnOrigins: ["https://admin.example.com"],
  fallback: "/app",
};
for (const [value, expected, why] of [
  ["/orders/42?tab=items", "/orders/42?tab=items", "a path on this origin"],
  [
    "https://admin.example.com/jobs",
    "https://admin.example.com/jobs",
    "an allowed origin",
  ],
  ["https://evil.example/steal", "/app", "another origin"],
  ["//evil.example/steal", "/app", "a protocol-relative address"],
  ["/auth/sign-in", "/app", "a sign-in page (a loop)"],
  ["javascript:alert(1)", "/app", "a script"],
  [null, "/app", "none"],
] as const) {
  checkEqual(`${why}: ${String(value)}`, safeReturnTo(value, rules), expected);
}

/* ------------------------------------------------------------------ */
step("authBase on another origin joins connect-src");

const remote = authUi({
  auth,
  basePath: "/auth",
  authBase: "https://id.example.com/api/auth",
  logger: noopLogger,
});
const remoteApp = new BunRouter();
remoteApp.use(remote.basePath, remote.router);
const remotePage = await remoteApp.fetch(`${ORIGIN}/auth/sign-in`);
const connect =
  cspDirectives(remotePage.headers.get("content-security-policy"))[
    "connect-src"
  ] ?? [];
check(
  "connect-src names https://id.example.com",
  connect.includes("https://id.example.com"),
  connect,
);
await checkRejects(
  "authBase that is neither a path nor an http(s) URL",
  () => authUi({ auth, authBase: "ftp://id.example.com", logger: noopLogger }),
  CONFIG,
);

/* ------------------------------------------------------------------ */
step('stepUp: the step-up handler for "Confirm it\'s you"');

const confirming = await served(
  authUi({
    auth,
    basePath: "/auth",
    stepUp: { endpoint: "/api/auth-step-up" },
    logger: noopLogger,
  }),
);
checkEqual("config.json: stepUp names the endpoint", confirming.config.stepUp, {
  endpoint: "/api/auth-step-up",
});
// Negative control: without the option the pages offer "Sign in again".
const unconfirmed = await served(
  authUi({ auth, basePath: "/auth", logger: noopLogger }),
);
checkEqual("without it: null", unconfirmed.config.stepUp ?? null, null);
await checkRejects(
  "an endpoint that is a URL",
  () =>
    authUi({
      auth,
      stepUp: { endpoint: "https://id.example.com/api/auth-step-up" },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /own origin/ },
);
await checkRejects(
  "an endpoint under the pages' basePath",
  () =>
    authUi({
      auth,
      basePath: "/auth",
      stepUp: { endpoint: "/auth/step-up" },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /basePath/ },
);
await checkRejects(
  "an endpoint under better-auth's base path",
  () =>
    authUi({
      auth,
      stepUp: { endpoint: "/api/auth/step-up" },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /better-auth's base path/ },
);
await checkRejects(
  "stepUp with authBase on another origin",
  () =>
    authUi({
      auth,
      authBase: "https://id.example.com/api/auth",
      stepUp: { endpoint: "/api/auth-step-up" },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /own origin/ },
);

/* ------------------------------------------------------------------ */
step("encryption: the public keys and the audience");

const keys = generateEncryptionKeys();
const sealed = await served(
  authUi({
    auth,
    basePath: "/auth",
    encryption: { publicKeys: keys.publicKey, audience: "shop-sign-in" },
    logger: noopLogger,
  }),
);
checkEqual(
  "config.json: the audience",
  sealed.config.encryption?.audience,
  "shop-sign-in",
);
checkEqual(
  "without it: no encryption",
  unconfirmed.config.encryption ?? null,
  null,
);
await checkRejects(
  "a key in the wrong format",
  () =>
    authUi({
      auth,
      encryption: { publicKeys: "bxp1.not-a-key" },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /keygen/ },
);
await checkRejects(
  "an empty audience",
  () =>
    authUi({
      auth,
      encryption: { publicKeys: keys.publicKey, audience: "" },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /audience/ },
);

/* ------------------------------------------------------------------ */
step("A CAPTCHA: better-auth's captcha() plugin, Turnstile");

const guarded = instance({
  plugins: [
    captcha({
      provider: "cloudflare-turnstile",
      secretKey: "turnstile-secret-placeholder",
      endpoints: ["/sign-in/email"],
    }),
  ],
});
const withKey = authUi({
  auth: guarded,
  basePath: "/auth",
  captcha: { siteKey: "1x00000000000000000000AA" },
  logger: noopLogger,
});
const captchaServed = await served(withKey, guarded);
checkEqual(
  "the widget the pages draw",
  captchaServed.config.captcha?.widget?.provider,
  "turnstile",
);
checkEqual("the endpoints it guards", captchaServed.config.captcha?.endpoints, [
  "/sign-in/email",
]);
check(
  "the secret key never reaches the pages",
  !JSON.stringify(captchaServed.config).includes(
    "turnstile-secret-placeholder",
  ),
);
const signInPage = await captchaServed.app.fetch(`${ORIGIN}/auth/sign-in`);
const csp = cspDirectives(signInPage.headers.get("content-security-policy"));
check(
  "Turnstile's host joins script-src and frame-src",
  (csp["script-src"] ?? []).includes("https://challenges.cloudflare.com") &&
    (csp["frame-src"] ?? []).includes("https://challenges.cloudflare.com"),
  csp,
);
const noCaptcha = cspDirectives(
  (await app.fetch(`${ORIGIN}/auth/sign-in`)).headers.get(
    "content-security-policy",
  ),
);
checkEqual(
  "an instance without one: no Turnstile host",
  (noCaptcha["script-src"] ?? []).includes("https://challenges.cloudflare.com"),
  false,
);

const keyless = createTestLogger();
const keylessUi = authUi({
  auth: guarded,
  basePath: "/auth",
  logger: keyless.logger,
});
await served(keylessUi, guarded);
check(
  "no site key: a start-up warning, since better-auth would refuse the form",
  keyless.events.some(
    (event) =>
      event.level === "warn" && event.message.includes("carries no site key"),
  ),
  keyless.events.map((event) => event.message),
);

/* ------------------------------------------------------------------ */
step("The language: a right-to-left one, and auth.* messages");

const arabic = authUi({
  auth,
  basePath: "/auth",
  locale: "ar",
  messages: { ar: { "auth.frame.notFoundTitle": "الصفحة غير موجودة" } },
  logger: noopLogger,
});
const arabicApp = new BunRouter();
arabicApp.use(arabic.basePath, arabic.router);
const arabicHtml = await (
  await arabicApp.fetch(`${ORIGIN}/auth/sign-in`)
).text();
checkEqual(
  "<html> is Arabic, right to left",
  /<html[^>]*>/.exec(arabicHtml)?.[0],
  '<html lang="ar" dir="rtl">',
);
await checkRejects(
  "a key the pages do not have",
  () =>
    authUi({
      auth,
      messages: { fr: { "auth.nope": "Non" } as never },
      logger: noopLogger,
    }),
  { ...CONFIG, message: /auth\.nope/ },
);

/* ------------------------------------------------------------------ */
step("Hand another UI the sign-in page: jobsUi({ unauthorized })");

checkEqual(
  "ui.unauthorized is the sign-in page and its parameter",
  ui.unauthorized,
  { redirectTo: "/auth/sign-in", returnParam: "next" },
);
const jobs = new BunJobs({
  namespace: "examples-ui-auth-options",
  driver: new MemoryDriver(),
});
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
  logger: noopLogger,
});
const console_ = jobsUi({
  api,
  basePath: "/admin/jobs",
  unauthorized: ui.unauthorized,
  logger: noopLogger,
});
const host = new BunHttpAdapter();
host.use(console_.basePath, console_.router);
const shell = parseShell(
  await (
    await host.fetch("/admin/jobs", { headers: { accept: "text/html" } })
  ).text(),
).config;
show("the jobs page's unauthorized", shell.unauthorized);
check(
  "its page sends a 401 to /auth/sign-in?next=…",
  JSON.stringify(shell.unauthorized).includes("/auth/sign-in") &&
    JSON.stringify(shell.unauthorized).includes('"next"'),
  shell.unauthorized,
);
await jobs.close();

/* ------------------------------------------------------------------ */
step("authUiLinks({ origin }): absolute links for e-mails and better-auth");

const links = authUiLinks({
  basePath: "/auth",
  origin: "https://app.example.com",
});
checkEqual(
  "error, for onAPIError.errorURL",
  links.error,
  "https://app.example.com/auth/error",
);
checkEqual(
  "signIn(returnTo)",
  links.signIn("/orders/42"),
  "https://app.example.com/auth/sign-in?returnTo=%2Forders%2F42",
);
checkEqual(
  "invitation(id)",
  links.invitation("inv_1"),
  "https://app.example.com/auth/accept-invitation/inv_1",
);
checkEqual(
  "ui.links, relative without origin",
  ui.links.signIn(),
  "/auth/sign-in",
);
const withTwoFactor = instance({ plugins: [twoFactor()] });
check(
  "an instance read by the pages: twoFactor on",
  (await authUi({ auth: withTwoFactor, logger: noopLogger }).description)
    .twoFactor.enabled,
);

summary();
