/**
 * What a scoring CAPTCHA tells you: an `onSignal` hook reading the
 * provider's score, the rule's action and why a token failed, the score
 * histogram the analytics recorder keeps, and each provider's health in
 * `security.status().captcha.providers`. reCAPTCHA v3 here, verified by
 * `fakeCaptchaVerifier()` from `./testing`, so nothing reaches Google.
 *
 * ```bash
 * bun 10-challenges/captcha-scores.ts
 * ```
 *
 * - **`onSignal`** is told `captcha.passed`, `captcha.failed` or
 *   `captcha.unavailable` for every verified token, with the provider in
 *   `detail.captcha`, the score in `detail.captchaScore`, the rule's action
 *   in `detail.captchaAction`, and why it failed or could not answer in
 *   `detail.captchaReason`.
 * - **`analyticsSignalHook({ recorder })`** counts them: `captcha
 *   { provider, outcome }`, `captcha.reason { provider, reason }`, and the
 *   scores as the histogram `captcha.score { provider, action, le }`, `le`
 *   one of `CAPTCHA_SCORE_BUCKETS` (`0.1` to `1.0`).
 * - **`status().captcha.providers`** gives each provider's `kind`, whether
 *   its answers carry a `score` and an `action`, and its health: `state`,
 *   `failures`, `downUntil`, `lastUnavailableAt`, `lastError`.
 */
import { createSecurity } from "@bunnery/security";
import {
  analyticsSignalHook,
  CAPTCHA_SCORE_BUCKETS,
  createAnalyticsRecorder,
} from "@bunnery/security/analytics";
import { captchaProviders, recaptcha } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { checkEqual, summary } from "../shared/check";
import { fakeClock } from "../shared/facts";
import { show, step, title } from "../shared/console";

title("CAPTCHA scores: onSignal, the score histogram, provider health");

const MINUTE = 60_000;
const clock = fakeClock(Date.UTC(2026, 11, 1, 9, 0, 0));
const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  action: "signup",
  tokens: {
    person: { score: 0.9 },
    unsure: { score: 0.55 },
    bot: { score: 0.1 },
    other: { score: 0.9, action: "login" },
    down: "500",
  },
});

const recorder = createAnalyticsRecorder({ service: "app", now: clock.now });
const countSignal = analyticsSignalHook({ recorder });
/** What onSignal was told about each CAPTCHA. */
const told: {
  event: string;
  provider?: string;
  score?: number;
  action?: string;
  reason?: string;
}[] = [];
const security = createSecurity<Request>({
  policy: {
    captcha: {
      rules: [
        {
          id: "signup",
          when: { path: { equals: "/signup" } },
          provider: "recaptcha",
          action: "signup",
          minScore: 0.5,
        },
      ],
    },
  },
  now: clock.now,
  onSignal: (event, facts, subject, detail) => {
    if (event.startsWith("captcha."))
      told.push({
        event,
        provider: detail?.captcha,
        score: detail?.captchaScore,
        action: detail?.captchaAction,
        reason: detail?.captchaReason,
      });
    countSignal(event, facts, subject, detail);
  },
  logger: () => {},
  captcha: captchaProviders({
    recaptcha: recaptcha({
      version: 3,
      siteKey: "recaptcha-site-key",
      secret: "recaptcha-secret-placeholder",
      verifyUrl: fake.url("recaptcha"),
      now: clock.now,
    }),
  }),
});
const handler = withSecurity(security, () => Response.json({ created: true }), {
  logger: () => {},
});

/** POSTs /signup with `token`: the status and the problem's code. */
async function signup(token: string) {
  const response = await handler(
    new Request("http://app.test/signup", {
      method: "POST",
      headers: { "x-captcha-response": token },
    }),
    { requestIP: () => ({ address: "203.0.113.7" }) },
  );
  const body = (await response.json()) as { code?: string };
  return `${response.status} ${body.code ?? "created"}`;
}

/* ------------------------------------------------------------------ */
step("four sign-ups: a person, an unsure one, a bot, another page's token");

checkEqual(
  "what each was answered",
  [
    await signup("person"),
    await signup("unsure"),
    await signup("bot"),
    await signup("other"),
  ],
  ["200 created", "200 created", "403 captcha_failed", "403 captcha_failed"],
);
show("what onSignal was told", told);
checkEqual(
  "the score, the action and the reason, per token",
  told.map(({ event, score, reason }) => [event, score, reason ?? null]),
  [
    ["captcha.passed", 0.9, null],
    ["captcha.passed", 0.55, null],
    ["captcha.failed", 0.1, "score"],
    ["captcha.failed", 0.9, "action"],
  ],
);
checkEqual(
  "the provider and the rule's action on each",
  [...new Set(told.map(({ provider, action }) => `${provider}/${action}`))],
  ["recaptcha/signup"],
);

/* ------------------------------------------------------------------ */
step("the analytics: outcomes, reasons, and the score histogram");

clock.advance(MINUTE);
const rows = recorder.flush().filter((row) => row.tier === undefined);
/** The minute rows of `metric`, as `dims → value`. */
const of = (metric: string) =>
  Object.fromEntries(
    rows
      .filter((row) => row.metric === metric)
      .map((row) => [JSON.stringify(row.dims), row.value]),
  );
show("captcha", of("captcha"));
checkEqual("captcha { provider, outcome }", of("captcha"), {
  [JSON.stringify({ provider: "recaptcha", outcome: "passed" })]: 2,
  [JSON.stringify({ provider: "recaptcha", outcome: "failed" })]: 2,
});
show("captcha.score", of("captcha.score"));
show("CAPTCHA_SCORE_BUCKETS", CAPTCHA_SCORE_BUCKETS);
const buckets = rows
  .filter((row) => row.metric === "captcha.score")
  .map((row) => [row.dims?.le, row.value] as const)
  .sort(([a], [b]) => Number(a) - Number(b));
checkEqual(
  "captcha.score: one score in each bucket it fell in (0.9 twice)",
  buckets,
  [
    ["0.1", 1],
    ["0.6", 1],
    ["0.9", 2],
  ],
);
checkEqual(
  "captcha.reason { provider, reason }",
  Object.values(of("captcha.reason")).reduce((a, b) => a + b, 0),
  2,
);

/* ------------------------------------------------------------------ */
step("status().captcha.providers: what it is, and its health");

const before = security.status().captcha?.providers[0];
show("before an outage", before);
checkEqual(
  "recaptcha: scored, action-checked, up",
  [
    before?.kind,
    before?.score,
    before?.action,
    before?.state,
    before?.lastError,
  ],
  ["recaptcha", true, true, "up", undefined],
);
checkEqual(
  "the provider down",
  await signup("down"),
  "503 captcha_unavailable",
);
const after = security.status().captcha?.providers[0];
show("after one unavailable answer", after);
checkEqual(
  "one failure counted, when and why, still up below the breaker's 5",
  [after?.state, after?.failures, after?.lastUnavailableAt, after?.lastError],
  ["up", 1, clock.now(), "unavailable"],
);
checkEqual(
  "and onSignal was told it could not answer",
  told.at(-1)?.event,
  "captcha.unavailable",
);

security.close();
await fake.close();
summary();
