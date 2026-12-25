/**
 * `requireCaptcha()`: a route that requires a CAPTCHA in code, whatever the
 * policy's rules cover. It marks a @bunnery/common route, as
 * `securityProfile()` does, and replaces the policy's choice of rule there.
 *
 * ```bash
 * bun 10-challenges/require-captcha.ts
 * ```
 *
 * - `requireCaptcha()` asks with the first provider registered.
 * - `requireCaptcha({ provider, action, minScore })` asks that provider,
 *   and checks the answer's action and score.
 * - `requireCaptcha("signup")` asks with the policy's rule `signup` on this
 *   route, whatever that rule's paths. Its `require` still says when it
 *   asks, and a rule turned off does not ask. An id the policy lacks asks
 *   with the first provider and logs an error once, so editing the policy
 *   never opens the route.
 * - A malformed argument is a `TypeError` at once. A provider that is not
 *   registered, or one whose answers carry no score or action when one is
 *   asked, is a `ConfigError` on the first request that reaches the route;
 *   so is a route that requires a CAPTCHA on an engine with no providers.
 *   The route fails rather than passing.
 */
import { BunHttpAdapter, ConfigError } from "@bunnery/common";
import type {
  BunRequest,
  BunResponse,
  RouterErrorMiddlewareHandler,
} from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import {
  captchaProviders,
  hcaptcha,
  recaptcha,
  turnstile,
} from "@bunnery/security/challenge";
import { installSecurity, requireCaptcha } from "@bunnery/security/http";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("requireCaptcha(): a CAPTCHA a route requires in code");

const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
  action: "login",
  score: 0.9,
  tokens: { bad: "fail", low: { score: 0.2, action: "login" } },
});

/** The providers: Turnstile first, then reCAPTCHA v3 and hCaptcha. */
const providers = () =>
  captchaProviders({
    turnstile: turnstile({
      siteKey: "turnstile-site-key",
      secret: "turnstile-secret-placeholder",
      verifyUrl: fake.url("turnstile"),
    }),
    recaptcha: recaptcha({
      version: 3,
      siteKey: "recaptcha-site-key",
      secret: "recaptcha-secret-placeholder",
      verifyUrl: fake.url("recaptcha"),
    }),
    hcaptcha: hcaptcha({
      siteKey: "hcaptcha-site-key",
      secret: "hcaptcha-secret-placeholder",
      verifyUrl: fake.url("hcaptcha"),
    }),
  });

/** The policy's rules: none covers a path; one asks on risk, one is off. */
const policy: SecurityPolicy = {
  captcha: {
    rules: [
      { id: "signup", profile: "signup", provider: "hcaptcha" },
      {
        id: "risky",
        profile: "risky",
        provider: "turnstile",
        require: "onRisk",
        riskAt: 50,
      },
      { id: "paused", profile: "paused", provider: "turnstile", mode: "off" },
    ],
  },
};

/** Errors the engine logged. */
const logged: string[] = [];
/** Errors the routes failed with. */
const failures: unknown[] = [];

const security = createSecurity<BunRequest>({
  policy,
  captcha: providers(),
  logger: (event) => {
    if (event.level === "error") logged.push(event.message);
  },
});
const app = new BunHttpAdapter(0, { logger: () => {} });
await installSecurity(app, security, { logger: () => {} });
const ok = (_req: BunRequest, res: BunResponse) => res.json({ ok: true });
app.post("/contact", requireCaptcha(), ok);
app.post(
  "/login",
  requireCaptcha({ provider: "recaptcha", action: "login", minScore: 0.5 }),
  ok,
);
app.post("/signup", requireCaptcha("signup"), ok);
app.post("/search", requireCaptcha("risky"), ok);
app.post("/paused", requireCaptcha("paused"), ok);
app.post("/gone", requireCaptcha("gone"), ok);
app.post("/unregistered", requireCaptcha({ provider: "friendly" }), ok);
app.post("/no-score", requireCaptcha({ minScore: 0.5 }), ok);
app.post("/open", ok);
app.use(((error, _req, res, _next) => {
  failures.push(error);
  res.status(500).json({ code: "failed" });
}) satisfies RouterErrorMiddlewareHandler);

let fresh = 0;
/** A token the fake passes, never used before. */
const good = () => `good-${++fresh}`;

/** POSTs `path`, with `token` when given: the status, code and providers offered. */
async function post(path: string, token?: string) {
  const response = await app.fetch(path, {
    method: "POST",
    remoteAddress: "198.51.100.5",
    headers: {
      accept: "application/json",
      ...(token === undefined ? {} : { "x-captcha-response": token }),
    },
  });
  const body = (await response.json()) as {
    code?: string;
    captcha?: { providers: { provider: string }[] };
  };
  return {
    status: response.status,
    code: body.code ?? "ok",
    providers: body.captcha?.providers.map((p) => p.provider) ?? [],
  };
}

step("requireCaptcha() — the first provider, on this route alone");
const contact = await post("/contact");
show("/contact without a token", contact);
checkEqual(
  "captcha_required, with Turnstile",
  [contact.code, contact.providers],
  ["captcha_required", ["turnstile"]],
);
checkEqual("a good token passes", (await post("/contact", good())).code, "ok");
checkEqual("a route without it is not asked", (await post("/open")).code, "ok");

step(
  "requireCaptcha({ provider, action, minScore }) — that provider, checked for both",
);
checkEqual("reCAPTCHA is offered", (await post("/login")).providers, [
  "recaptcha",
]);
checkEqual(
  "score 0.9, action login: through",
  (await post("/login", good())).code,
  "ok",
);
checkEqual(
  "score 0.2: captcha_failed",
  (await post("/login", "low")).code,
  "captcha_failed",
);

step('requireCaptcha("signup") — the policy\'s rule, whatever its paths');
checkEqual(
  "the rule's provider, hCaptcha, is asked",
  (await post("/signup")).providers,
  ["hcaptcha"],
);
checkEqual(
  "an onRisk rule still asks only on risk: a calm request goes through",
  (await post("/search")).code,
  "ok",
);
checkEqual(
  "a rule turned off does not ask",
  (await post("/paused")).code,
  "ok",
);
checkEqual(
  "an id the policy lacks still asks, with the first provider",
  [(await post("/gone")).code, (await post("/gone")).providers],
  ["captcha_required", ["turnstile"]],
);
checkEqual("…and is logged once", logged, [
  '@bunnery/security: the CAPTCHA rule "gone" a route requires is not in the policy; the route asks with turnstile instead',
]);

step("A malformed argument is a TypeError at once");
for (const [argument, message] of [
  [
    { action: "a b" },
    'requireCaptcha(): action must be 1 to 100 letters, digits, "/" and "_"; got "a b"',
  ],
  [
    { minScore: 2 },
    "requireCaptcha(): minScore must be a number from 0 to 1; got 2",
  ],
  [{ provider: "" }, "requireCaptcha(): provider must be a provider's name"],
  [{ score: 1 }, 'requireCaptcha(): unknown option "score"'],
] as const) {
  let thrown: unknown;
  try {
    requireCaptcha(argument as never);
  } catch (error) {
    thrown = error;
  }
  check(
    `${JSON.stringify(argument)}: ${message}`,
    thrown instanceof TypeError && thrown.message.startsWith(message),
  );
}
let badId: unknown;
try {
  requireCaptcha("not an id");
} catch (error) {
  badId = error;
}
check(
  '"not an id" (a space in a rule id) is a TypeError',
  badId instanceof TypeError,
);

step("What the engine cannot honour is a ConfigError on the first request");
for (const [path, part] of [
  ["/unregistered", 'names provider "friendly", which is not registered'],
  ["/no-score", "asks for minScore, but turnstile's answers carry no score"],
] as const) {
  failures.length = 0;
  checkEqual(
    `${path}: the route fails`,
    (await post(path, good())).status,
    500,
  );
  const error = failures[0];
  check(
    `…with a ConfigError: ${part}`,
    error instanceof ConfigError && error.message.includes(part),
  );
}

step(
  "An engine with no CAPTCHA providers fails the route rather than passing it",
);
const bare = createSecurity<BunRequest>({ policy: {}, logger: () => {} });
const bareApp = new BunHttpAdapter(0, { logger: () => {} });
await installSecurity(bareApp, bare, { logger: () => {} });
const bareFailures: unknown[] = [];
bareApp.post("/contact", requireCaptcha(), ok);
bareApp.use(((error, _req, res, _next) => {
  bareFailures.push(error);
  res.status(500).json({});
}) satisfies RouterErrorMiddlewareHandler);
const refused = await bareApp.fetch("/contact", {
  method: "POST",
  remoteAddress: "198.51.100.5",
});
await refused.body?.cancel();
checkEqual("a 500, not a pass", refused.status, 500);
check(
  "a ConfigError: no CAPTCHA providers",
  bareFailures[0] instanceof ConfigError &&
    bareFailures[0].message.includes(
      "a route requires a CAPTCHA, but the engine has no CAPTCHA providers",
    ),
);

bare.close();
security.close();
await fake.close();
summary();
