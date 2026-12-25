/**
 * When the CAPTCHA provider cannot answer: a rule's `onUnavailable`, the
 * breaker that stops calling a provider that is down, and what
 * `status().captcha` says about it. The provider is a fake verifier that
 * answers `500` for the token `down`, so the outage is on demand.
 *
 * ```bash
 * bun 10-challenges/captcha-outages.ts
 * ```
 *
 * - `onUnavailable: "closed"` (the default) answers `503
 *   captcha_unavailable` with `retry-after`.
 * - `"open"` lets the request through unverified and signals
 *   `captcha.unavailable`. A refused token is still refused, and a provider
 *   that refuses our own request (a wrong secret) is never let through: it
 *   answers `503` and logs an error, once a minute.
 * - `{ fallback: "pow" }` answers `captcha_required` naming the proof of
 *   work, which an API client solves with `solvePowChallenge`. Its token is
 *   accepted only while the rule's provider is failing, so a bot cannot
 *   skip the CAPTCHA for it on a healthy day.
 * - The breaker (`captchaProviders()`'s `breaker: { failures, window,
 *   cooldown }`) marks a provider down after that many outages in a row,
 *   raises the `captcha.unavailable` warning, answers without calling it,
 *   then lets one trial call decide. `breaker: false` turns it off.
 * - `withSecurity` runs the gate on a plain `Bun.serve` handler; here the
 *   handler is called as `Bun.serve` would call it.
 */
import { createSecurity } from "@bunnery/security";
import type { SecurityWarning } from "@bunnery/security";
import {
  captchaProviders,
  powChallenge,
  solvePowChallenge,
  turnstile,
} from "@bunnery/security/challenge";
import type {
  CaptchaProvidersOptions,
  PowChallengeData,
} from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("CAPTCHA outages: onUnavailable, the fallback and the breaker");

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  fallback: "pass",
  tokens: { down: "500", wrong: "bad-secret", bad: "fail" },
});

/** What Bun.serve passes as its second argument: the client's address. */
const server = { requestIP: () => ({ address: "203.0.113.7" }) };

let fresh = 0;
/** A token the fake passes, never used before. */
const good = () => `good-${++fresh}`;

/** The problem a refusal carries. */
interface Problem {
  code: string;
  captcha?: { providers: { provider: string; data: unknown }[] };
}

/** A sign-up route with one CAPTCHA rule (`rule` added to it), on a clock the tour moves. */
function signup(
  rule: Record<string, unknown>,
  providers: CaptchaProvidersOptions = {},
) {
  let now = 1_000_000;
  const signals: string[] = [];
  const warnings: SecurityWarning[] = [];
  const errors: string[] = [];
  const security = createSecurity<Request>({
    policy: {
      captcha: {
        rules: [
          {
            id: "signup",
            when: { path: { equals: "/signup" } },
            provider: "turnstile",
            ...rule,
          },
        ],
      },
    },
    now: () => now,
    onSignal: (event, _facts, _subject, detail) =>
      signals.push(`${event}:${detail?.captcha}`),
    onWarning: (warning) => warnings.push(warning),
    logger: (event) => {
      if (event.level === "error") errors.push(event.message);
    },
    captcha: captchaProviders(
      {
        turnstile: turnstile({
          siteKey: "turnstile-site-key",
          secret: "turnstile-secret-placeholder",
          verifyUrl: fake.url("turnstile"),
          now: () => now,
        }),
        pow: powChallenge({
          secret: "a-proof-of-work-signing-secret-32+",
          maxNumber: 500,
          now: () => now,
        }),
      },
      providers,
    ),
  });
  const handler = withSecurity(
    security,
    () => Response.json({ created: true }),
    { logger: () => {}, captcha: { body: true } },
  );
  /** POSTs /signup with `headers`, or a form body when `form` is given. */
  const send = async (headers: Record<string, string> = {}, form?: string) => {
    const response = await handler(
      new Request("http://app.test/signup", {
        method: "POST",
        headers:
          form === undefined
            ? headers
            : { "content-type": "application/x-www-form-urlencoded" },
        ...(form === undefined ? {} : { body: form }),
      }),
      server,
    );
    const body = (await response.json()) as Problem;
    return {
      status: response.status,
      code: body.code ?? "created",
      providers: body.captcha?.providers ?? [],
      retryAfter: response.headers.get("retry-after"),
    };
  };
  const state = () => security.status().captcha?.providers[0];
  return {
    security,
    send,
    state,
    signals,
    warnings,
    errors,
    advance: (ms: number) => (now += ms),
  };
}

const token = (value: string) => ({ "x-captcha-response": value });

step('"closed", the default — the request is refused with a 503');
{
  const t = signup({});
  const down = await t.send(token("down"));
  show("a token while the provider is down", down);
  checkEqual(
    "503 captcha_unavailable",
    [down.status, down.code],
    [503, "captcha_unavailable"],
  );
  check("with a retry-after", down.retryAfter !== null);
  checkEqual("it signalled", t.signals, ["captcha.unavailable:turnstile"]);
  t.security.close();
}

step(
  '"open" — let through unverified, but never a refused token or a wrong secret',
);
{
  const t = signup({ onUnavailable: "open" });
  checkEqual(
    "a token while the provider is down: through",
    (await t.send(token("down"))).code,
    "created",
  );
  checkEqual(
    "a refused token is still refused",
    (await t.send(token("bad"))).code,
    "captcha_failed",
  );
  const wrong = await t.send(token("wrong"));
  checkEqual(
    "the provider refusing our own secret: 503, never let through",
    [wrong.status, wrong.code],
    [503, "captcha_unavailable"],
  );
  await t.send(token("wrong"));
  checkEqual("logged once, not per request", t.errors, [
    "@bunnery/security: the CAPTCHA provider turnstile refused our own request (a wrong secret or key?); its tokens cannot be verified, and requests that need one are refused",
  ]);
  t.advance(61_000);
  await t.send(token("wrong"));
  checkEqual("…and again a minute later", t.errors.length, 2);
  t.security.close();
}

step('{ fallback: "pow" } — the proof of work, only while the provider fails');
{
  const t = signup({ onUnavailable: { fallback: "pow" } });
  const asked = await t.send(token("down"));
  checkEqual(
    "captcha_required, naming the proof of work",
    [asked.status, asked.code, asked.providers.map((p) => p.provider)],
    [403, "captcha_required", ["pow"]],
  );
  const solution = solvePowChallenge(
    asked.providers[0]?.data as PowChallengeData,
  );
  check("an API client solves it", typeof solution === "string");
  const passed = await t.send(
    {},
    new URLSearchParams({ altcha: solution ?? "" }).toString(),
  );
  checkEqual("its answer in the altcha field passes", passed.code, "created");
  checkEqual(
    "signalled as a pass by the proof of work",
    t.signals.at(-1),
    "captcha.passed:pow",
  );
  t.security.close();

  // A healthy provider: the same kind of answer is not accepted.
  const healthy = signup({ onUnavailable: { fallback: "pow" } });
  const issued = await powChallenge({
    secret: "a-proof-of-work-signing-secret-32+",
    maxNumber: 500,
  }).issue({ client: "203.0.113.7", risk: 0, hostname: "app.test" });
  const early = solvePowChallenge(issued.data as PowChallengeData) ?? "";
  const refused = await healthy.send(
    {},
    new URLSearchParams({ altcha: early }).toString(),
  );
  checkEqual(
    "while Turnstile is up, a proof of work is refused and Turnstile is asked",
    [refused.status, refused.providers.map((p) => p.provider)],
    [403, ["turnstile"]],
  );
  healthy.security.close();
}

step("The breaker — down after 2 outages, no calls while down, then one trial");
{
  const t = signup(
    {},
    { breaker: { failures: 2, window: "10s", cooldown: "20s" } },
  );
  await t.send(token("down"));
  checkEqual(
    "after one outage: still up, 1 failure",
    [t.state()?.state, t.state()?.failures],
    ["up", 1],
  );
  await t.send(token("down"));
  show("status().captcha.providers[0]", t.state());
  checkEqual("after two: down", t.state()?.state, "down");
  checkEqual("for the cooldown", t.state()?.downUntil, 1_000_000 + 20_000);
  checkEqual(
    "the warning",
    t.warnings.map((w) => w.message),
    [
      "@bunnery/security: the CAPTCHA provider turnstile could not answer 2 times in a row; it is treated as down for 20s, and the rules' onUnavailable answers for it",
    ],
  );
  check(
    "…which status() lists too",
    t.security.status().warnings.some((w) => w.kind === "captcha.unavailable"),
  );
  const calls = fake.calls.length;
  checkEqual(
    "while down, a good token gets the 503 at once",
    (await t.send(token(good()))).status,
    503,
  );
  checkEqual("…with no call to the provider", fake.calls.length, calls);
  t.advance(20_000);
  checkEqual("after the cooldown: trial", t.state()?.state, "trial");
  checkEqual(
    "a good token on the trial call passes",
    (await t.send(token(good()))).code,
    "created",
  );
  checkEqual(
    "and the provider is up again",
    [t.state()?.state, t.state()?.failures],
    ["up", 0],
  );
  t.security.close();
}

step("breaker: false — every request calls the provider");
{
  const t = signup({}, { breaker: false });
  for (let i = 0; i < 6; i++) await t.send(token("down"));
  checkEqual("six outages later, still up", t.state()?.state, "up");
  t.security.close();
}

await fake.close();
summary();
