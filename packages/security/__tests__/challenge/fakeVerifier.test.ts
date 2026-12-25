/**
 * `fakeCaptchaVerifier()` and the published test keys from
 * `@bunnery/security/testing`: what each script answers in each protocol,
 * the test keys in test mode, and a hanging verification released on close.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { hcaptcha, turnstile } from "../../lib/challenge/captcha";
import { recaptcha } from "../../lib/challenge/recaptcha";
import type { ChallengeContext } from "../../lib/challenge/types";
import {
  HCAPTCHA_TEST_KEYS,
  RECAPTCHA_V2_TEST_KEYS,
  TURNSTILE_TEST_KEYS,
  fakeCaptchaVerifier,
} from "../../lib/testing/index";

const CONTEXT: ChallengeContext = {
  client: "203.0.113.10",
  risk: 0,
  hostname: "app.test",
};

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  tokens: {
    good: "pass",
    reused: "duplicate",
    old: "expired",
    risky: { score: 0.2 },
    test: { testKey: true, hostname: "example.com" },
  },
});
afterAll(() => fake.close());

/** The raw answer the fake gives `token` in `protocol`. */
async function raw(
  protocol: "turnstile" | "hcaptcha" | "recaptcha",
  token: string,
) {
  const response = await fetch(fake.url(protocol), {
    method: "POST",
    body: new URLSearchParams({ secret: "s", response: token }),
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

describe("fakeCaptchaVerifier", () => {
  it("answers each protocol's own error codes", async () => {
    expect((await raw("turnstile", "reused")).body["error-codes"]).toEqual([
      "timeout-or-duplicate",
    ]);
    expect((await raw("hcaptcha", "reused")).body["error-codes"]).toEqual([
      "already-seen-response",
    ]);
    expect((await raw("hcaptcha", "old")).body["error-codes"]).toEqual([
      "expired-input-response",
    ]);
    expect((await raw("recaptcha", "nobody")).body["error-codes"]).toEqual([
      "invalid-input-response",
    ]);
  });

  it("answers a score as each provider does: hCaptcha's inverted to a risk", async () => {
    expect((await raw("recaptcha", "risky")).body.score).toBe(0.2);
    expect((await raw("hcaptcha", "risky")).body.score).toBeCloseTo(0.8, 10);
    const assessment = await hcaptcha({
      siteKey: "k",
      secret: "s",
      verifyUrl: fake.url("hcaptcha"),
    }).assess("risky", { minScore: 0.5 }, CONTEXT);
    expect(assessment.score).toBeCloseTo(0.2, 10);
    expect(assessment.reason).toBe("score");
  });

  it("records every call, and takes a JSON body", async () => {
    const before = fake.calls.length;
    await fetch(fake.url("turnstile"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: "s", response: "good" }),
    });
    expect(fake.calls.slice(before)).toEqual([
      { provider: "turnstile", body: { secret: "s", response: "good" } },
    ]);
  });

  it("changes a token's script, and releases a hanging call when closed", async () => {
    const own = await fakeCaptchaVerifier();
    own.script("late", "pass");
    expect(
      (await fetch(own.url("recaptcha"), {
        method: "POST",
        body: new URLSearchParams({ response: "late" }),
      }).then((r) => r.json())) as { success: boolean },
    ).toMatchObject({ success: true });
    own.script("stuck", "hang");
    const stuck = fetch(own.url("recaptcha"), {
      method: "POST",
      body: new URLSearchParams({ response: "stuck" }),
    }).then(
      (r) => r.status,
      () => "closed",
    );
    await Bun.sleep(20);
    await own.close();
    expect([503, "closed"]).toContain(await stuck);
  });
});

describe("fakeCaptchaVerifier's JSON protocols", () => {
  /** The fake's raw answer to a JSON post. */
  const post = async (
    protocol: "recaptcha-enterprise" | "friendly-captcha",
    body: unknown,
    headers: Record<string, string>,
  ) => {
    const response = await fetch(fake.url(protocol), {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  };
  const enterprise = (
    token: string,
    headers: Record<string, string> = { "x-goog-api-key": "k" },
  ) =>
    post("recaptcha-enterprise", { event: { token, siteKey: "s" } }, headers);
  const friendly = (
    token: string,
    headers: Record<string, string> = { "x-api-key": "k" },
  ) => post("friendly-captcha", { response: token, sitekey: "s" }, headers);

  it("answers reCAPTCHA Enterprise's assessment: a score, an invalid reason, the API's errors", async () => {
    const good = await enterprise("good");
    expect(good.status).toBe(200);
    expect(good.body).toMatchObject({
      tokenProperties: { valid: true, hostname: "app.test" },
      riskAnalysis: { reasons: [] },
      event: { token: "good", siteKey: "s" },
    });
    expect((await enterprise("risky")).body).toMatchObject({
      riskAnalysis: { score: 0.2, reasons: ["AUTOMATION"] },
    });
    expect((await enterprise("reused")).body).toMatchObject({
      tokenProperties: { valid: false, invalidReason: "DUPE" },
    });
    expect((await enterprise("old")).body).toMatchObject({
      tokenProperties: { valid: false, invalidReason: "EXPIRED" },
    });
    // A bearer token or a `key` in the query authenticates as well.
    expect(
      (await enterprise("good", { authorization: "Bearer t" })).status,
    ).toBe(200);
    expect((await enterprise("good", {})).status).toBe(401);
  });

  it("answers Friendly Captcha's siteverify: the origin, its error codes, 401 without the key", async () => {
    const good = await friendly("good");
    expect(good.body).toMatchObject({
      success: true,
      data: { challenge: { origin: "https://app.test" } },
    });
    expect((await friendly("reused")).body).toMatchObject({
      success: false,
      error: { error_code: "response_duplicate" },
    });
    expect((await friendly("old")).body).toMatchObject({
      error: { error_code: "response_timeout" },
    });
    expect((await friendly("nobody")).body).toMatchObject({
      error: { error_code: "response_invalid" },
    });
    const keyless = await friendly("good", {});
    expect(keyless.status).toBe(401);
    expect(keyless.body).toMatchObject({
      error: { error_code: "auth_required" },
    });
  });
});

describe("the published test keys", () => {
  it("pass Turnstile in test mode, marked as a test key", async () => {
    const provider = turnstile({
      ...TURNSTILE_TEST_KEYS.pass,
      testMode: true,
      verifyUrl: fake.url("turnstile"),
    });
    const assessment = await provider.assess("test", {}, CONTEXT);
    expect(assessment.ok).toBe(true);
    expect(assessment.testKey).toBe(true);
    expect(TURNSTILE_TEST_KEYS.hostname).toBe("example.com");
  });

  it("name the secrets the providers recognise as test secrets", () => {
    const savedEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(() => turnstile(TURNSTILE_TEST_KEYS.pass)).toThrow(
        /published test secret/,
      );
      expect(() =>
        turnstile({ siteKey: "k", secret: TURNSTILE_TEST_KEYS.spentSecret }),
      ).toThrow(/published test secret/);
      expect(() => hcaptcha(HCAPTCHA_TEST_KEYS.pass)).toThrow(
        /published test secret/,
      );
      expect(() =>
        recaptcha({ version: 2, ...RECAPTCHA_V2_TEST_KEYS }),
      ).toThrow(/published test secret/);
    } finally {
      process.env.NODE_ENV = savedEnv;
    }
  });
});
