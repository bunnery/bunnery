/**
 * CAPTCHA rules beyond "every request": when a rule asks, which provider
 * judges the token, a middling score, a remembered pass, a dry run, and the
 * `captcha` action of a list entry. Every token goes to a fake verifier, so
 * nothing here reaches Cloudflare, hCaptcha or Google.
 *
 * ```bash
 * bun 10-challenges/captcha-rules.ts
 * ```
 *
 * - `require: "onChallenge"` asks a request the engine would challenge for
 *   a token on the request instead, for an API client that cannot follow a
 *   challenge page. With no challenge flow, a request elsewhere is blocked.
 * - `require: "onRisk"` with `riskAt` asks a request whose risk (here its
 *   bot signals) reaches `riskAt`, and leaves a calm one alone.
 * - `provider: ["turnstile", "hcaptcha"]` lists alternatives: the refusal
 *   names both in order, and `x-captcha-provider` sends a token to the
 *   second.
 * - `escalate: { below, to }` on a reCAPTCHA v3 rule answers a middling
 *   score with a checkbox (`captcha_required` naming `to` alone); under
 *   `minScore` is `captcha_failed`.
 * - `remember: "10m"` sets a signed cookie on a pass, and a request that
 *   carries it is not asked again by that rule.
 * - `mode: "dryRun"` verifies a token when there is one and never refuses;
 *   `mode: "off"` skips the rule. `requestSecurity(req).captcha` tells the
 *   handler what the gate made of the request.
 * - A list entry with `action: "captcha"` asks its client for a token on
 *   any route, with the first provider when no rule covers it.
 * - `explain()` names the rule that would ask (`captcha:<id>`).
 */
import { BunHttpAdapter } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { createSecurity, requestFacts } from "@bunnery/security";
import {
  captchaProviders,
  hcaptcha,
  recaptcha,
  turnstile,
} from "@bunnery/security/challenge";
import { installSecurity, requestSecurity } from "@bunnery/security/http";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("CAPTCHA rules: when to ask, which provider, and what it costs");

const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
  tokens: {
    bad: "fail",
    "score-0.9": { score: 0.9, action: "quote" },
    "score-0.5": { score: 0.5, action: "quote" },
    "score-0.2": { score: 0.2, action: "quote" },
  },
});

/** Every signal the engine raised, by name. */
const signals: string[] = [];

const security = createSecurity<BunRequest>({
  policy: {
    lists: [{ id: "suspect", ip: "203.0.113.10", action: "captcha" }],
    // One address sends every request here, refused ones included; the
    // offence ladder would ban it part way, so it is off for this tour.
    ladder: false,
    botSignals: { challengeAt: 100 },
    requestRules: {
      rules: [
        { id: "api", when: { path: { prefix: "/api/" } }, action: "challenge" },
      ],
    },
    captcha: {
      rules: [
        {
          id: "orders",
          when: { path: { equals: "/api/orders" } },
          provider: "turnstile",
          require: "onChallenge",
        },
        {
          id: "search",
          when: { path: { equals: "/search" } },
          provider: "turnstile",
          require: "onRisk",
          riskAt: 1,
        },
        {
          id: "login",
          when: { path: { equals: "/login" } },
          provider: ["turnstile", "hcaptcha"],
        },
        {
          id: "quote",
          when: { path: { equals: "/quote" } },
          provider: "recaptcha",
          action: "quote",
          minScore: 0.3,
          escalate: { below: 0.7, to: "turnstile" },
        },
        {
          id: "contact",
          when: { path: { equals: "/contact" } },
          provider: "turnstile",
          remember: "10m",
        },
        {
          id: "beta",
          when: { path: { equals: "/beta" } },
          provider: "turnstile",
          mode: "dryRun",
        },
        {
          id: "retired",
          when: { path: { equals: "/retired" } },
          provider: "turnstile",
          mode: "off",
        },
      ],
    },
  },
  captcha: captchaProviders(
    {
      turnstile: turnstile({
        siteKey: "turnstile-site-key",
        secret: "turnstile-secret-placeholder",
        verifyUrl: fake.url("turnstile"),
      }),
      hcaptcha: hcaptcha({
        siteKey: "hcaptcha-site-key",
        secret: "hcaptcha-secret-placeholder",
        verifyUrl: fake.url("hcaptcha"),
      }),
      recaptcha: recaptcha({
        version: 3,
        siteKey: "recaptcha-site-key",
        secret: "recaptcha-secret-placeholder",
        verifyUrl: fake.url("recaptcha"),
      }),
    },
    { secret: "a-remembered-pass-signing-secret-32+" },
  ),
  onSignal: (event) => signals.push(event),
  logger: () => {},
});

const app = new BunHttpAdapter(0, { logger: () => {} });
await installSecurity(app, security, { logger: () => {} });
for (const path of [
  "/api/orders",
  "/api/stock",
  "/search",
  "/login",
  "/quote",
  "/contact",
  "/beta",
  "/retired",
  "/free",
]) {
  app.post(path, (req, res) => {
    const gate = requestSecurity(req)?.captcha;
    res.json({ outcome: gate?.outcome ?? "none", rule: gate?.rule ?? null });
  });
}

/** A browser's request headers: a real User-Agent, JSON accepted. */
const BROWSER = {
  "user-agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
};

/** What a request answered: its status, problem code or handler's outcome, and the problem's providers. */
interface Answer {
  status: number;
  code: string;
  providers: string[];
  cookie: string | null;
}

let fresh = 0;
/** A token the fake passes, never used before (each is single use). */
const good = () => `good-${++fresh}`;

/** POSTs `path` from `ip` with `headers`; what came back. */
async function post(
  path: string,
  headers: Record<string, string> = {},
  ip = "198.51.100.5",
): Promise<Answer> {
  const response = await app.fetch(path, {
    method: "POST",
    remoteAddress: ip,
    headers: { ...BROWSER, ...headers },
  });
  const body = (await response.json()) as {
    code?: string;
    outcome?: string;
    captcha?: { providers: { provider: string }[] };
  };
  return {
    status: response.status,
    code: body.code ?? body.outcome ?? "",
    providers: body.captcha?.providers.map((p) => p.provider) ?? [],
    cookie: response.headers.get("set-cookie"),
  };
}

const token = (value: string) => ({ "x-captcha-response": value });

step(
  'require: "onChallenge" — a token on the request instead of a challenge page',
);
const orders = await post("/api/orders");
show("/api/orders, no token", orders);
checkEqual(
  "the challenge becomes captcha_required",
  [orders.status, orders.code],
  [403, "captcha_required"],
);
checkEqual(
  "a good token passes",
  (await post("/api/orders", token(good()))).code,
  "passed",
);
checkEqual(
  "a challenged route no rule covers is blocked (no challenge flow here)",
  (await post("/api/stock")).status,
  403,
);
checkEqual(
  "…and a token does not open it",
  (await post("/api/stock", token(good()))).status,
  403,
);

step('require: "onRisk" — asked only when the bot signals reach riskAt');
checkEqual(
  "curl's User-Agent (risk 1) is asked",
  (await post("/search", { "user-agent": "curl/8.5.0" })).code,
  "captcha_required",
);
checkEqual("a browser (risk 0) is not", (await post("/search")).code, "none");

step(
  "Several providers — the refusal names both, x-captcha-provider picks one",
);
const login = await post("/login");
checkEqual("both providers, in order", login.providers, [
  "turnstile",
  "hcaptcha",
]);
const before = fake.calls.length;
checkEqual(
  "a token sent with x-captcha-provider: hcaptcha passes",
  (
    await post("/login", {
      ...token(good()),
      "x-captcha-provider": "hcaptcha",
    })
  ).code,
  "passed",
);
checkEqual(
  "…and was judged by hCaptcha",
  fake.calls.slice(before).map((c) => c.provider),
  ["hcaptcha"],
);
const first = fake.calls.length;
await post("/login", token(good()));
checkEqual(
  "without the header, the first listed provider judges it",
  fake.calls.slice(first).map((c) => c.provider),
  ["turnstile"],
);
checkEqual(
  "a refused token is captcha_failed",
  (await post("/login", token("bad"))).code,
  "captcha_failed",
);

step("escalate — a middling reCAPTCHA v3 score gets a checkbox");
checkEqual(
  "score 0.9: through",
  (await post("/quote", token("score-0.9"))).code,
  "passed",
);
const middling = await post("/quote", token("score-0.5"));
checkEqual(
  "score 0.5: captcha_required, naming Turnstile alone",
  [middling.code, middling.providers],
  ["captcha_required", ["turnstile"]],
);
checkEqual(
  "score 0.2, under minScore: captcha_failed",
  (await post("/quote", token("score-0.2"))).code,
  "captcha_failed",
);
checkEqual(
  "the middling score signalled captcha.escalated",
  signals.includes("captcha.escalated"),
  true,
);

step('remember: "10m" — a pass is remembered by a signed cookie');
const contact = await post("/contact", token(good()));
const cookie = contact.cookie?.split(";")[0] ?? "";
show("the cookie's name", cookie.split("=")[0]);
checkEqual(
  "the pass set a cookie",
  cookie.startsWith("bun-security-captcha="),
  true,
);
checkEqual(
  "the next request with it is not asked",
  (await post("/contact", { cookie })).code,
  "remembered",
);
checkEqual(
  "without it, it is",
  (await post("/contact")).code,
  "captcha_required",
);
checkEqual(
  "another User-Agent with the same cookie is asked again",
  (await post("/contact", { cookie, "user-agent": "OtherBrowser/1.0" })).code,
  "captcha_required",
);

step(
  'mode: "dryRun" verifies and reports, never refuses; "off" skips the rule',
);
checkEqual(
  "dry run, no token: the handler runs",
  (await post("/beta")).status,
  200,
);
const dry = await post("/beta", token("bad"));
checkEqual(
  "dry run, a bad token: the handler runs and sees it failed",
  [dry.status, dry.code],
  [200, "failed"],
);
checkEqual("off: not asked at all", (await post("/retired")).code, "none");

step('A list entry\'s action "captcha" — asked on any route');
const suspect = await post("/free", {}, "203.0.113.10");
checkEqual(
  "the listed client is asked on a route no rule covers, with the first provider",
  [suspect.code, suspect.providers],
  ["captcha_required", ["turnstile"]],
);
checkEqual(
  "…and passes with a good token",
  (await post("/free", token(good()), "203.0.113.10")).code,
  "passed",
);
checkEqual("another client is not asked", (await post("/free")).code, "none");

step("explain() names the rule that would ask");
const explained = await security.explain(
  requestFacts(new Request("http://localhost/login", { method: "POST" }), {
    peer: "198.51.100.5",
  }),
);
const captchaSteps = explained.steps.filter((s) => s.check === "captcha");
show("its captcha step", captchaSteps);
checkEqual(
  "the step names captcha:login",
  captchaSteps.map((s) => s.rule),
  ["captcha:login"],
);

security.close();
await fake.close();
summary();
