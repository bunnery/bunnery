/**
 * Friendly Captcha v2 over its `siteverify`, against the fake verifier
 * through the real `fetch` and against canned answers: what is posted (the
 * JSON body, the `X-API-Key` header, the global and EU hosts, never the
 * client's address), every error code sorted, `5xx` and `429`, timeouts,
 * oversized and non-JSON answers, the origin's host check, the 16 KB
 * limit, replay, the options it refuses, and the widget under the
 * challenge page's CSP. No call leaves the machine.
 */
import { ConfigError } from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import type { VerifyFetch } from "../../lib/challenge/captcha";
import { friendlyCaptcha } from "../../lib/challenge/friendlyCaptcha";
import type { FriendlyCaptchaOptions } from "../../lib/challenge/friendlyCaptcha";
import { challengeCsp, challengePage } from "../../lib/challenge/page";
import type { ChallengeContext } from "../../lib/challenge/types";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const CONTEXT: ChallengeContext = {
  client: "203.0.113.10",
  risk: 0,
  hostname: "app.test",
  userAgent: "Mozilla/5.0 (test)",
};

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  fallback: "pass",
  tokens: {
    bad: "fail",
    reused: "duplicate",
    old: "expired",
    wrong: "bad-secret",
    busy: "internal-error",
    boom: "500",
    slow: "hang",
    elsewhere: { hostname: "evil.test" },
  },
});
afterAll(() => fake.close());

/** One post the provider made. */
interface Posted {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

/** The real `fetch`, recording each post. */
function recording() {
  const posted: Posted[] = [];
  const post: VerifyFetch<string> = (url, init) => {
    posted.push({
      url,
      headers: { ...init.headers },
      body: JSON.parse(init.body) as Record<string, unknown>,
    });
    return fetch(url, init);
  };
  return { fetch: post, posted };
}

/** A canned answer: `status` with `body` (a JSON value or raw text). */
function canned(status: number, body: unknown) {
  const posted: Posted[] = [];
  const post: VerifyFetch<string> = (url, init) => {
    posted.push({
      url,
      headers: { ...init.headers },
      body: JSON.parse(init.body) as Record<string, unknown>,
    });
    return Promise.resolve(
      typeof body === "string"
        ? new Response(body, { status })
        : Response.json(body, { status }),
    );
  };
  return { fetch: post, posted };
}

let n = 0;
/** A token the fake passes, never used before. */
const fresh = () => `token-${++n}-${crypto.randomUUID()}`;

/** A provider against the fake. */
function provider(extra: Partial<FriendlyCaptchaOptions> = {}) {
  return friendlyCaptcha({
    siteKey: "site",
    apiKey: "demo-key-not-a-real-secret",
    verifyUrl: fake.url("friendly-captcha"),
    ...extra,
  });
}

/** A canned provider. */
function cannedProvider(status: number, body: unknown) {
  return friendlyCaptcha({
    siteKey: "site",
    apiKey: "demo-key-not-a-real-secret",
    fetch: canned(status, body).fetch,
  });
}

/** A passing answer naming `origin`. */
const passing = (origin: string) => ({
  success: true,
  data: {
    event_id: "ev_1",
    challenge: { timestamp: "2026-12-24T00:00:00Z", origin },
    risk_intelligence: null,
  },
});

/** A directive's sources in a policy. */
function sources(csp: string, directive: string): string[] {
  const part = csp.split("; ").find((p) => p.startsWith(`${directive} `));
  return part ? part.split(" ").slice(1) : [];
}

describe("friendlyCaptcha: the call", () => {
  it("posts response and sitekey as JSON to the global host, the key in X-API-Key", async () => {
    const verifier = canned(200, passing("https://app.test"));
    const assessment = await friendlyCaptcha({
      siteKey: "site",
      apiKey: "demo-key-not-a-real-secret",
      fetch: verifier.fetch,
    }).assess("tok", {}, CONTEXT);
    expect(assessment.ok).toBe(true);
    expect(assessment.provider).toBe("friendly-captcha");
    expect(assessment.hostname).toBe("app.test");
    const [call] = verifier.posted;
    expect(call.url).toBe(
      "https://global.frcapi.com/api/v2/captcha/siteverify",
    );
    expect(call.headers).toEqual({
      "content-type": "application/json",
      "x-api-key": "demo-key-not-a-real-secret",
    });
    // Friendly Captcha takes no client address: none is sent.
    expect(call.body).toEqual({ response: "tok", sitekey: "site" });
  });

  it("verifies on the EU host with endpoint: 'eu'", async () => {
    const verifier = canned(200, passing("https://app.test"));
    await friendlyCaptcha({
      siteKey: "site",
      apiKey: "demo-key-not-a-real-secret",
      endpoint: "eu",
      fetch: verifier.fetch,
    }).assess("tok", {}, CONTEXT);
    expect(verifier.posted[0].url).toBe(
      "https://eu.frcapi.com/api/v2/captcha/siteverify",
    );
  });

  it("passes the fake's token through the real fetch", async () => {
    const verifier = recording();
    const token = fresh();
    const assessment = await provider({ fetch: verifier.fetch }).assess(
      token,
      {},
      CONTEXT,
    );
    expect(assessment).toMatchObject({
      ok: true,
      score: undefined,
      action: undefined,
      hostname: "app.test",
      codes: [],
    });
    expect(fake.calls.at(-1)).toEqual({
      provider: "friendly-captcha",
      body: { response: token, sitekey: "site" },
    });
  });

  it("is refused by the fake without its key, as the API refuses it", async () => {
    const response = await fetch(fake.url("friendly-captcha"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ response: "good", sitekey: "site" }),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      success: false,
      error: { error_code: "auth_required" },
    });
  });
});

describe("friendlyCaptcha: the answers", () => {
  it("calls our configuration's errors misconfigured, never the token's", async () => {
    for (const [status, code] of [
      [401, "auth_required"],
      [401, "auth_invalid"],
      [400, "sitekey_invalid"],
      [400, "response_missing"],
      [400, "bad_request"],
      // The same codes in a 200 answer are still ours.
      [200, "auth_invalid"],
    ] as const) {
      const assessment = await cannedProvider(status, {
        success: false,
        error: { error_code: code, detail: "no" },
      }).assess("tok", {}, CONTEXT);
      expect(assessment.reason, `${status} ${code}`).toBe("misconfigured");
      expect(assessment.unavailable, code).toBe(true);
      expect(assessment.codes, code).toEqual([code]);
    }
  });

  it("rejects an invalid, expired or reused token, naming the code", async () => {
    for (const code of [
      "response_invalid",
      "response_timeout",
      "response_duplicate",
    ]) {
      const assessment = await cannedProvider(200, {
        success: false,
        error: { error_code: code, detail: "no" },
      }).assess("tok", {}, CONTEXT);
      expect(assessment.reason, code).toBe("rejected");
      expect(assessment.unavailable, code).toBe(false);
      expect(assessment.codes, code).toEqual([code]);
    }
    expect((await provider().assess("bad", {}, CONTEXT)).codes).toEqual([
      "response_invalid",
    ]);
    expect((await provider().assess("reused", {}, CONTEXT)).codes).toEqual([
      "response_duplicate",
    ]);
    expect((await provider().assess("old", {}, CONTEXT)).codes).toEqual([
      "response_timeout",
    ]);
  });

  it("calls a 5xx and 429 unavailable, a wrong key misconfigured, a hang unavailable in time", async () => {
    for (const status of [429, 500, 502, 503]) {
      const assessment = await cannedProvider(status, "down").assess(
        "tok",
        {},
        CONTEXT,
      );
      expect(assessment.reason, String(status)).toBe("unavailable");
      expect(assessment.detail, String(status)).toBe(
        `verify endpoint answered ${status}`,
      );
    }
    expect((await provider().assess("wrong", {}, CONTEXT)).reason).toBe(
      "misconfigured",
    );
    expect((await provider().assess("busy", {}, CONTEXT)).reason).toBe(
      "unavailable",
    );
    expect((await provider().assess("boom", {}, CONTEXT)).reason).toBe(
      "unavailable",
    );
    const started = performance.now();
    const slow = await provider({ timeoutMs: 100 }).assess("slow", {}, CONTEXT);
    expect(slow.reason).toBe("unavailable");
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("calls a non-JSON or oversized 200 unavailable, and a 4xx without a body misconfigured", async () => {
    expect(
      (await cannedProvider(200, "<html>").assess("t", {}, CONTEXT)).reason,
    ).toBe("unavailable");
    const huge = await cannedProvider(200, {
      ...passing("https://app.test"),
      pad: "x".repeat(70_000),
    }).assess("t", {}, CONTEXT);
    expect(huge.reason).toBe("unavailable");
    expect(huge.detail).toBe("verification failed: answer too large");
    const bare = await cannedProvider(403, "forbidden").assess(
      "t",
      {},
      CONTEXT,
    );
    expect(bare.reason).toBe("misconfigured");
    expect(bare.codes).toEqual([]);
  });
});

describe("friendlyCaptcha: the checks", () => {
  it("checks the origin's host, its port aside", async () => {
    expect(
      (
        await cannedProvider(200, passing("https://app.test:8443")).assess(
          "t",
          {},
          CONTEXT,
        )
      ).ok,
    ).toBe(true);
    for (const origin of ["https://evil.test", "", "not a url"]) {
      const assessment = await cannedProvider(200, passing(origin)).assess(
        "t",
        {},
        CONTEXT,
      );
      expect(assessment.reason, JSON.stringify(origin)).toBe("host");
    }
    expect((await provider().assess("elsewhere", {}, CONTEXT)).reason).toBe(
      "host",
    );
    fake.script("elsewhere-2", { hostname: "evil.test" });
    expect(
      (
        await provider({ hostnames: ["evil.test"] }).assess(
          "elsewhere-2",
          {},
          CONTEXT,
        )
      ).ok,
    ).toBe(true);
  });

  it("fails a check asking for a score or an action its answers cannot carry", async () => {
    expect(
      (await provider().assess(fresh(), { minScore: 0.5 }, CONTEXT)).reason,
    ).toBe("score");
    expect(
      (await provider().assess(fresh(), { action: "login" }, CONTEXT)).reason,
    ).toBe("action");
  });

  it("takes a token up to 16 KB, and refuses a longer one unsent, in characters or bytes", async () => {
    const p = provider();
    const fits = "a".repeat(16_384);
    fake.script(fits, "pass");
    expect((await p.assess(fits, {}, CONTEXT)).ok).toBe(true);
    const before = fake.calls.length;
    expect((await p.assess("a".repeat(16_385), {}, CONTEXT)).reason).toBe(
      "oversized",
    );
    // 6,000 characters, 18,000 bytes: Friendly Captcha would answer
    // bad_request, which is ours, so it is refused here first.
    expect((await p.assess("€".repeat(6000), {}, CONTEXT)).reason).toBe(
      "oversized",
    );
    expect((await p.assess("", {}, CONTEXT)).reason).toBe("missing");
    expect(fake.calls.length).toBe(before);
  });

  it("judges a token once: the second time is a replay, never posted", async () => {
    const p = provider();
    const token = fresh();
    expect((await p.assess(token, {}, CONTEXT)).ok).toBe(true);
    const before = fake.calls.length;
    expect((await p.assess(token, {}, CONTEXT)).reason).toBe("replayed");
    expect(fake.calls.length).toBe(before);
  });
});

describe("friendlyCaptcha: the options", () => {
  it("refuses what it cannot use, with a ConfigError", () => {
    const loose = friendlyCaptcha as (options: object) => unknown;
    const base = { siteKey: "k", apiKey: "a" };
    expect(() => loose({ ...base, action: "login" })).toThrow(
      "friendlyCaptcha(): action is not supported, because Friendly Captcha's answer names no action and every token would be refused; remove the action option",
    );
    expect(() => loose({ ...base, secret: "s" })).toThrow(
      "friendlyCaptcha(): secret is not taken: pass the API key as apiKey",
    );
    expect(() => loose({ siteKey: "k" })).toThrow(
      "friendlyCaptcha(): apiKey is required",
    );
    expect(() => loose({ ...base, endpoint: "us" })).toThrow(
      'friendlyCaptcha(): endpoint must be "global" or "eu"; got "us"',
    );
    expect(() => loose({ ...base, siteKey: "" })).toThrow(
      "friendlyCaptcha(): siteKey is required",
    );
    expect(() => loose({ ...base, endpoint: "us" })).toThrow(ConfigError);
  });

  it("says what its answers carry", () => {
    expect(provider().answers).toEqual({
      score: false,
      action: false,
      cdata: false,
      maxTokenLength: 16_384,
      tokenLifetimeMs: 1_800_000,
    });
    expect(provider().field).toBe("frc-captcha-response");
  });
});

describe("friendlyCaptcha: the widget", () => {
  it("renders the widget, starts it at once and submits when it completes, under the CSP", async () => {
    const descriptor = await provider({ siteKey: 'si"te' }).issue(CONTEXT);
    expect(descriptor.scripts).toEqual([
      "https://cdn.jsdelivr.net/npm/@friendlycaptcha/sdk@1.1.5/site.compat.min.js",
    ]);
    expect(descriptor.html).toBe(
      '<div class="frc-captcha" data-sitekey="si&quot;te" data-start="auto"></div>',
    );
    expect(descriptor.script).toContain('"frc:widget.complete"');
    expect(descriptor.data).toEqual({
      siteKey: 'si"te',
      field: "frc-captcha-response",
    });
    const csp = challengeCsp(descriptor, "n");
    expect(sources(csp, "script-src")).toEqual([
      "'nonce-n'",
      "https://cdn.jsdelivr.net",
    ]);
    expect(sources(csp, "frame-src")).toEqual(["https://*.frcapi.com"]);
    expect(sources(csp, "connect-src")).toEqual([
      "'self'",
      "https://*.frcapi.com",
    ]);
    const page = await challengePage(descriptor, {
      action: "/__bun-security/challenge",
      returnTo: "/",
      title: "Checking",
      status: 403,
    }).text();
    expect(page).toContain('class="frc-captcha"');
    expect(page).toContain("frc:widget.complete");
  });

  it("points the widget at the EU endpoint with endpoint: 'eu'", async () => {
    const descriptor = await provider({ endpoint: "eu" }).issue(CONTEXT);
    expect(descriptor.html).toContain('data-api-endpoint="eu"');
  });
});
