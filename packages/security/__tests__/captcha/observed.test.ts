/**
 * What the CAPTCHA gate lets operators see: `status().captcha` names each
 * provider's kind and what its answers carry, and its last error code; the
 * analytics count why tokens failed (`captcha.reason`) and the scores
 * answers carried, per action (`captcha.score`). Each with its negative
 * control.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { analyticsSignalHook } from "../../lib/analytics/index";
import {
  ANALYTICS_METRICS,
  CAPTCHA_SCORE_BUCKETS,
  createAnalyticsRecorder,
  scoreBucket,
} from "../../lib/analytics/recorder";
import { captchaProviders } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import { powChallenge } from "../../lib/challenge/pow";
import { recaptcha } from "../../lib/challenge/recaptcha";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  action: "signup",
  fallback: "pass",
  tokens: { down: "500", wrong: "bad-secret", bad: "fail" },
});
afterAll(() => fake.close());

const server = { requestIP: () => ({ address: "203.0.113.7" }) };

let n = 0;
/** A token the fake answers with `score`, never seen before. */
function scored(score: number, action = "signup"): string {
  const token = `s-${++n}-${crypto.randomUUID()}`;
  fake.script(token, { score, action });
  return token;
}

/** A failing token, never seen before. */
function failing(): string {
  const token = `f-${++n}-${crypto.randomUUID()}`;
  fake.script(token, "fail");
  return token;
}

/** An engine with Turnstile, reCAPTCHA v3 and the proof of work, its signals counted. */
function setup(rule: Record<string, unknown>) {
  const recorder = createAnalyticsRecorder({ service: "api" });
  const details: unknown[] = [];
  const hook = analyticsSignalHook({ recorder });
  const security = createSecurity<Request>({
    policy: {
      captcha: {
        rules: [
          { id: "signup", when: { path: { equals: "/signup" } }, ...rule },
        ],
      },
    } as unknown as SecurityPolicy,
    logger: () => {},
    onSignal: (event, facts, subject, detail) => {
      details.push({ event, ...detail });
      hook(event, facts, subject, detail);
    },
    captcha: captchaProviders(
      {
        turnstile: turnstile({
          siteKey: "ts-key",
          secret: "s",
          verifyUrl: fake.url("turnstile"),
        }),
        recaptcha: recaptcha({
          version: 3,
          siteKey: "rc-key",
          secret: "s",
          verifyUrl: fake.url("recaptcha"),
        }),
        pow: powChallenge({ secret: "a-pow-secret-of-at-least-32-chars!!" }),
      },
      { breaker: { failures: 5, window: "10s", cooldown: "20s" } },
    ),
  });
  const handler = withSecurity(security, () => new Response("ok"), {
    logger: () => {},
  });
  const send = (value: string) =>
    handler(
      new Request("http://app.test/signup", {
        method: "POST",
        headers: { "x-captcha-response": value },
      }),
      server,
    );
  const flushed: ReturnType<typeof recorder.flush> = [];
  /** The recorder's rows of `metric` so far, as `dims=value`, sorted. */
  const rows = (metric: string) =>
    flushed
      .concat(...(flushed.push(...recorder.flush({ all: true })), []))
      .filter((row) => row.metric === metric)
      .map(
        (row) =>
          `${Object.entries(row.dims ?? {})
            .map(([k, v]) => `${k}:${v}`)
            .join(",")}=${row.value}`,
      )
      .sort();
  return { security, send, rows, details };
}

describe("status().captcha", () => {
  it("names each provider's kind and what its answers carry", () => {
    const { security } = setup({ provider: "turnstile" });
    expect(security.status().captcha?.providers).toEqual([
      {
        provider: "turnstile",
        kind: "turnstile",
        score: false,
        action: true,
        state: "up",
        failures: 0,
        downUntil: undefined,
        lastUnavailableAt: undefined,
        lastError: undefined,
      },
      {
        provider: "recaptcha",
        kind: "recaptcha",
        score: true,
        action: true,
        state: "up",
        failures: 0,
        downUntil: undefined,
        lastUnavailableAt: undefined,
        lastError: undefined,
      },
      {
        provider: "pow",
        kind: "pow",
        score: false,
        action: false,
        state: "up",
        failures: 0,
        downUntil: undefined,
        lastUnavailableAt: undefined,
        lastError: undefined,
      },
    ]);
  });

  it("keeps the provider's last error code, and our reason when it gave none", async () => {
    const { security, send } = setup({ provider: "turnstile" });
    expect((await send("wrong")).status).toBe(503);
    const turnstileOf = () =>
      security
        .status()
        .captcha?.providers.find((p) => p.provider === "turnstile");
    expect(turnstileOf()?.lastError).toBe("invalid-input-secret");
    expect((await send("down")).status).toBe(503);
    expect(turnstileOf()?.lastError).toBe("unavailable");
    // A verdict on a token is no outage: the last error stands.
    expect((await send(failing())).status).toBe(403);
    expect(turnstileOf()?.lastError).toBe("unavailable");
  });
});

describe("the analytics", () => {
  it("count why tokens failed, by provider and reason", async () => {
    const { send, rows } = setup({ provider: "turnstile" });
    await send(failing());
    await send(failing());
    await send("down");
    expect(rows(ANALYTICS_METRICS.captchaReasons)).toEqual([
      "provider:turnstile,reason:rejected=2",
      "provider:turnstile,reason:unavailable=1",
    ]);
    // The outcomes stay counted as before.
    expect(rows(ANALYTICS_METRICS.captcha)).toEqual([
      "provider:turnstile,outcome:failed=2",
      "provider:turnstile,outcome:unavailable=1",
    ]);
  });

  it("count the scores answers carried, per provider and action", async () => {
    const { send, rows, details } = setup({
      provider: "recaptcha",
      action: "signup",
      minScore: 0.5,
    });
    expect((await send(scored(0.9))).status).toBe(200);
    expect((await send(scored(0.9))).status).toBe(200);
    expect((await send(scored(0.3))).status).toBe(403);
    expect(rows(ANALYTICS_METRICS.captchaScores)).toEqual([
      "provider:recaptcha,action:signup,le:0.3=1",
      "provider:recaptcha,action:signup,le:0.9=2",
    ]);
    expect(details.at(-1)).toEqual({
      event: "captcha.failed",
      captcha: "recaptcha",
      captchaReason: "score",
      captchaScore: 0.3,
      captchaAction: "signup",
    });
  });

  it("negative control: a provider with no score adds nothing to the histogram", async () => {
    const { send, rows } = setup({ provider: "turnstile" });
    expect((await send(scored(0.9))).status).toBe(200);
    expect(rows(ANALYTICS_METRICS.captchaScores)).toEqual([]);
  });
});

describe("scoreBucket", () => {
  it("puts each score in the first bucket it is at most", () => {
    expect(scoreBucket(0)).toBe("0.1");
    expect(scoreBucket(0.1)).toBe("0.1");
    expect(scoreBucket(0.3)).toBe("0.3");
    expect(scoreBucket(0.35)).toBe("0.4");
    expect(scoreBucket(0.7)).toBe("0.7");
    expect(scoreBucket(1)).toBe("1.0");
    expect(CAPTCHA_SCORE_BUCKETS).toHaveLength(10);
  });

  it("has no bucket for no score or one outside 0 to 1", () => {
    expect(scoreBucket(undefined)).toBeUndefined();
    expect(scoreBucket(-0.1)).toBeUndefined();
    expect(scoreBucket(1.1)).toBeUndefined();
    expect(scoreBucket(Number.NaN)).toBeUndefined();
  });
});
