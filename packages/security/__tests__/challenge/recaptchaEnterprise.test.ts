/**
 * reCAPTCHA Enterprise over its assessments API, against the fake verifier
 * through the real `fetch` and against canned answers: what is posted (the
 * URL, the JSON event, the API key header, the bearer token), every
 * `invalidReason`, the API's refusals (`4xx` misconfigured, `5xx` and `429`
 * unavailable), timeouts, oversized and non-JSON answers, the host, action
 * and score checks, replay, the options it refuses, and the widget for a
 * score key, a checkbox and an invisible key. No call leaves the machine.
 */
import { ConfigError } from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import type { VerifyFetch } from "../../lib/challenge/captcha";
import { challengeCsp, challengePage } from "../../lib/challenge/page";
import { recaptchaEnterprise } from "../../lib/challenge/recaptchaEnterprise";
import type { RecaptchaEnterpriseOptions } from "../../lib/challenge/recaptchaEnterprise";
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
  action: "login",
  score: 0.9,
  fallback: "pass",
  tokens: {
    bad: "fail",
    reused: "duplicate",
    old: "expired",
    wrong: "bad-secret",
    busy: "internal-error",
    boom: "500",
    slow: "hang",
    bot: { score: 0.2 },
    elsewhere: { hostname: "evil.test" },
    signup: { action: "signup" },
  },
});
afterAll(() => fake.close());

/** One post the provider made, as the fake's caller saw it. */
interface Posted {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: { event: Record<string, unknown> };
}

/** The real `fetch`, recording each post. */
function recording() {
  const posted: Posted[] = [];
  const post: VerifyFetch<string> = (url, init) => {
    posted.push({
      url,
      headers: { ...init.headers },
      body: JSON.parse(init.body) as Posted["body"],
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
      body: JSON.parse(init.body) as Posted["body"],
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
function provider(extra: Partial<RecaptchaEnterpriseOptions> = {}) {
  return recaptchaEnterprise({
    siteKey: "site",
    project: "demo-project",
    apiKey: "demo-key-not-a-real-secret",
    verifyUrl: fake.url("recaptcha-enterprise"),
    ...extra,
  });
}

/** A valid assessment. */
const ASSESSMENT = {
  name: "projects/1/assessments/a",
  tokenProperties: {
    valid: true,
    invalidReason: "INVALID_REASON_UNSPECIFIED",
    hostname: "app.test",
    action: "login",
    createTime: "2026-12-24T00:00:00Z",
  },
  riskAnalysis: { score: 0.9, reasons: [] },
};

/** A directive's sources in a policy. */
function sources(csp: string, directive: string): string[] {
  const part = csp.split("; ").find((p) => p.startsWith(`${directive} `));
  return part ? part.split(" ").slice(1) : [];
}

describe("recaptchaEnterprise: the call", () => {
  it("posts the event as JSON to the project's assessments, the API key in a header", async () => {
    const verifier = canned(200, ASSESSMENT);
    const assessment = await recaptchaEnterprise({
      siteKey: "site",
      project: "demo-project",
      apiKey: "demo-key-not-a-real-secret",
      action: "login",
      fetch: verifier.fetch,
    }).assess("tok", {}, CONTEXT);
    expect(assessment.ok).toBe(true);
    expect(assessment.provider).toBe("recaptcha-enterprise");
    const [call] = verifier.posted;
    expect(call.url).toBe(
      "https://recaptchaenterprise.googleapis.com/v1/projects/demo-project/assessments",
    );
    // The key never goes in the URL, where logs and proxies keep it.
    expect(call.url).not.toContain("key=");
    expect(call.headers).toEqual({
      "content-type": "application/json",
      "x-goog-api-key": "demo-key-not-a-real-secret",
    });
    expect(call.body).toEqual({
      event: {
        token: "tok",
        siteKey: "site",
        expectedAction: "login",
        userIpAddress: "203.0.113.10",
        userAgent: "Mozilla/5.0 (test)",
      },
    });
  });

  it("leaves out the client's address with sendClientIp: false, and what the request did not have", async () => {
    const verifier = recording();
    await provider({ sendClientIp: false, fetch: verifier.fetch }).assess(
      fresh(),
      {},
      { client: "203.0.113.10", risk: 0, hostname: "app.test" },
    );
    expect(Object.keys(verifier.posted[0].body.event).sort()).toEqual([
      "siteKey",
      "token",
    ]);
  });

  it("sends a check's action as the expected one, over the provider's", async () => {
    const verifier = recording();
    await provider({ action: "signup", fetch: verifier.fetch }).assess(
      fresh(),
      { action: "login" },
      CONTEXT,
    );
    expect(verifier.posted[0].body.event.expectedAction).toBe("login");
  });

  it("asks the token source for each verification and sends a bearer token", async () => {
    let asked = 0;
    const verifier = recording();
    const p = provider({
      apiKey: undefined,
      token: () => Promise.resolve(`access-${++asked}`),
      fetch: verifier.fetch,
    });
    expect((await p.assess(fresh(), {}, CONTEXT)).ok).toBe(true);
    expect((await p.assess(fresh(), {}, CONTEXT)).ok).toBe(true);
    expect(asked).toBe(2);
    expect(verifier.posted.map((call) => call.headers.authorization)).toEqual([
      "Bearer access-1",
      "Bearer access-2",
    ]);
    expect(verifier.posted[0].headers["x-goog-api-key"]).toBeUndefined();
  });

  it("calls a failing token source unavailable, an empty one misconfigured, posting nothing", async () => {
    const verifier = recording();
    const failing = await provider({
      apiKey: undefined,
      token: () => Promise.reject(new Error("metadata server down")),
      fetch: verifier.fetch,
    }).assess(fresh(), {}, CONTEXT);
    expect(failing.reason).toBe("unavailable");
    expect(failing.detail).toBe("verification failed: metadata server down");
    const empty = await provider({
      apiKey: undefined,
      token: () => Promise.resolve(""),
      fetch: verifier.fetch,
    }).assess(fresh(), {}, CONTEXT);
    expect(empty.reason).toBe("misconfigured");
    expect(empty.unavailable).toBe(true);
    expect(verifier.posted).toHaveLength(0);
  });

  it("bounds a hanging token source by timeoutMs", async () => {
    const started = performance.now();
    const slow = await provider({
      apiKey: undefined,
      token: () => new Promise<string>(() => {}),
      timeoutMs: 100,
    }).assess(fresh(), {}, CONTEXT);
    expect(slow.reason).toBe("unavailable");
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("is refused by the fake without a credential, as the API refuses it", async () => {
    const response = await fetch(fake.url("recaptcha-enterprise"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: { token: "good", siteKey: "site" } }),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { status: "UNAUTHENTICATED" },
    });
  });
});

describe("recaptchaEnterprise: the answers", () => {
  it("passes a valid token with its score, action and hostname", async () => {
    const assessment = await provider().assess(fresh(), {}, CONTEXT);
    expect(assessment).toMatchObject({
      ok: true,
      score: 0.9,
      action: "login",
      hostname: "app.test",
      reason: undefined,
      unavailable: false,
      testKey: false,
    });
  });

  it("rejects every invalidReason, naming it in the codes", async () => {
    for (const reason of [
      "MALFORMED",
      "EXPIRED",
      "DUPE",
      "SITE_MISMATCH",
      "MISSING",
      "BROWSER_ERROR",
      "UNKNOWN_INVALID_REASON",
    ]) {
      const assessment = await recaptchaEnterprise({
        siteKey: "site",
        project: "demo-project",
        apiKey: "demo-key-not-a-real-secret",
        fetch: canned(200, {
          tokenProperties: { valid: false, invalidReason: reason },
          riskAnalysis: { score: 0, reasons: [] },
        }).fetch,
      }).assess("tok", {}, CONTEXT);
      expect(assessment.reason, reason).toBe("rejected");
      expect(assessment.unavailable, reason).toBe(false);
      expect(assessment.codes, reason).toEqual([reason]);
    }
    // An invalid token without a reason is still rejected.
    const bare = await recaptchaEnterprise({
      siteKey: "site",
      project: "demo-project",
      apiKey: "demo-key-not-a-real-secret",
      fetch: canned(200, { tokenProperties: { valid: false } }).fetch,
    }).assess("tok", {}, CONTEXT);
    expect(bare.reason).toBe("rejected");
    expect(bare.codes).toEqual(["INVALID"]);
  });

  it("rejects the fake's bad, reused and expired tokens", async () => {
    const p = provider();
    expect((await p.assess("bad", {}, CONTEXT)).codes).toEqual(["MALFORMED"]);
    expect((await p.assess("reused", {}, CONTEXT)).codes).toEqual(["DUPE"]);
    expect((await p.assess("old", {}, CONTEXT)).codes).toEqual(["EXPIRED"]);
  });

  it("keeps the score's reasons in the codes, for logs", async () => {
    const assessment = await recaptchaEnterprise({
      siteKey: "site",
      project: "demo-project",
      apiKey: "demo-key-not-a-real-secret",
      fetch: canned(200, {
        ...ASSESSMENT,
        riskAnalysis: { score: 0.7, reasons: ["LOW_CONFIDENCE_SCORE"] },
      }).fetch,
    }).assess("tok", {}, CONTEXT);
    expect(assessment.ok).toBe(true);
    expect(assessment.codes).toEqual(["LOW_CONFIDENCE_SCORE"]);
    const bot = await provider().assess("bot", {}, CONTEXT);
    expect(bot.codes).toEqual(["AUTOMATION"]);
  });

  it("calls a 4xx misconfigured, a 5xx and 429 unavailable, naming the API's status", async () => {
    for (const [status, code, reason] of [
      [400, "INVALID_ARGUMENT", "misconfigured"],
      [401, "UNAUTHENTICATED", "misconfigured"],
      [403, "PERMISSION_DENIED", "misconfigured"],
      [404, "NOT_FOUND", "misconfigured"],
      [429, "RESOURCE_EXHAUSTED", "unavailable"],
      [500, "INTERNAL", "unavailable"],
      [503, "UNAVAILABLE", "unavailable"],
    ] as const) {
      const assessment = await recaptchaEnterprise({
        siteKey: "site",
        project: "demo-project",
        apiKey: "demo-key-not-a-real-secret",
        fetch: canned(status, {
          error: { code: status, message: "no", status: code },
        }).fetch,
      }).assess("tok", {}, CONTEXT);
      expect(assessment.reason, String(status)).toBe(reason);
      expect(assessment.unavailable, String(status)).toBe(true);
      expect(assessment.codes, String(status)).toEqual([code]);
      expect(assessment.detail, String(status)).toBe(
        `verify endpoint answered ${status} (${code})`,
      );
    }
  });

  it("calls the fake's wrong key misconfigured, its outage, 500 and hang unavailable", async () => {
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

  it("calls a refusal without a JSON body misconfigured, and an unreadable 200 unavailable", async () => {
    const make = (status: number, body: unknown) =>
      recaptchaEnterprise({
        siteKey: "site",
        project: "demo-project",
        apiKey: "demo-key-not-a-real-secret",
        fetch: canned(status, body).fetch,
      }).assess("tok", {}, CONTEXT);
    const html = await make(403, "<html>forbidden</html>");
    expect(html.reason).toBe("misconfigured");
    expect(html.codes).toEqual([]);
    expect((await make(200, "not json")).reason).toBe("unavailable");
    expect((await make(200, { name: "x" })).reason).toBe("unavailable");
    const huge = await make(200, { pad: "x".repeat(70_000) });
    expect(huge.reason).toBe("unavailable");
    expect(huge.detail).toBe("verification failed: answer too large");
  });
});

describe("recaptchaEnterprise: the checks", () => {
  it("refuses a token solved on another host, unless hostnames lists it", async () => {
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

  it("checks the action, the provider's or a check's", async () => {
    expect(
      (await provider({ action: "login" }).assess("signup", {}, CONTEXT))
        .reason,
    ).toBe("action");
    fake.script("signup-2", { action: "signup" });
    expect(
      (await provider().assess("signup-2", { action: "signup" }, CONTEXT)).ok,
    ).toBe(true);
  });

  it("checks a score key's score at 0.5 by default; a checkbox key's only when asked", async () => {
    const low = await provider().assess("bot", {}, CONTEXT);
    expect(low.reason).toBe("score");
    expect(low.score).toBe(0.2);
    fake.script("bot-2", { score: 0.2 });
    expect(
      (await provider({ size: "normal" }).assess("bot-2", {}, CONTEXT)).ok,
    ).toBe(true);
    fake.script("bot-3", { score: 0.2 });
    expect(
      (
        await provider({ size: "normal" }).assess(
          "bot-3",
          { minScore: 0.5 },
          CONTEXT,
        )
      ).reason,
    ).toBe("score");
    fake.script("person", { score: 0.6 });
    expect(
      (await provider({ minScore: 0.7 }).assess("person", {}, CONTEXT)).reason,
    ).toBe("score");
  });

  it("judges a token once, and lets one the API could not judge be sent again", async () => {
    const p = provider();
    const token = fresh();
    expect((await p.assess(token, {}, CONTEXT)).ok).toBe(true);
    const before = fake.calls.length;
    expect((await p.assess(token, {}, CONTEXT)).reason).toBe("replayed");
    expect(fake.calls.length).toBe(before);
    fake.script("flaky", "500");
    expect((await p.assess("flaky", {}, CONTEXT)).reason).toBe("unavailable");
    fake.script("flaky", "pass");
    expect((await p.assess("flaky", {}, CONTEXT)).ok).toBe(true);
  });

  it("refuses an empty or over-long token unsent", async () => {
    const p = provider();
    const before = fake.calls.length;
    expect((await p.assess("", {}, CONTEXT)).reason).toBe("missing");
    expect((await p.assess("x".repeat(8193), {}, CONTEXT)).reason).toBe(
      "oversized",
    );
    expect(fake.calls.length).toBe(before);
  });
});

describe("recaptchaEnterprise: the options", () => {
  it("refuses what it cannot use, with a ConfigError", () => {
    const loose = recaptchaEnterprise as (options: object) => unknown;
    const base = { siteKey: "k", project: "p-1", apiKey: "a" };
    expect(() => loose({ siteKey: "k", project: "p-1" })).toThrow(
      "recaptchaEnterprise(): set exactly one of apiKey (an API key) and token (a function returning an access token)",
    );
    expect(() => loose({ ...base, token: () => Promise.resolve("t") })).toThrow(
      /set exactly one of apiKey/,
    );
    expect(() => loose({ ...base, secret: "legacy" })).toThrow(
      "recaptchaEnterprise(): secret is not taken: the assessments API is authenticated by apiKey or by token. A key's legacy secret works only with recaptcha()",
    );
    for (const [extra, message] of [
      [{ apiKey: "" }, /apiKey must be a non-empty string/],
      [{ apiKey: undefined, token: "t" }, /token must be a function/],
      [{ project: "a/b" }, /project must be a Google Cloud project id/],
      [{ project: undefined }, /project must be/],
      [{ action: "log in" }, /action must be letters/],
      [{ size: "huge" }, /size must be/],
      [{ minScore: 2 }, /minScore must be a number from 0 to 1/],
      [{ siteKey: "" }, /^recaptchaEnterprise\(\): siteKey is required$/],
      [
        { timeoutMs: 0 },
        /^recaptchaEnterprise\(\): timeoutMs must be a positive whole number; got 0$/,
      ],
    ] as const) {
      expect(() => loose({ ...base, ...extra }), String(message)).toThrow(
        message,
      );
      expect(() => loose({ ...base, ...extra })).toThrow(ConfigError);
    }
  });

  it("says what its answers carry", () => {
    expect(provider().answers).toEqual({
      score: true,
      action: true,
      cdata: false,
      maxTokenLength: 8192,
      tokenLifetimeMs: 120_000,
    });
    expect(provider().field).toBe("g-recaptcha-response");
  });
});

describe("recaptchaEnterprise: the widget", () => {
  it("executes a score key on load, at its action, under the CSP", async () => {
    const descriptor = await provider({
      siteKey: "si</script>te",
      action: "signup",
    }).issue(CONTEXT);
    expect(descriptor.scripts).toEqual([
      "https://www.google.com/recaptcha/enterprise.js?render=si%3C%2Fscript%3Ete&onload=bunSecurityRecaptcha",
    ]);
    expect(descriptor.html).toContain('name="g-recaptcha-response"');
    expect(descriptor.script).toContain("grecaptcha.enterprise.execute(");
    expect(descriptor.script).toContain('{ action: "signup" }');
    expect(descriptor.script).not.toContain("</script>");
    expect(descriptor.data).toEqual({
      siteKey: "si</script>te",
      field: "g-recaptcha-response",
      action: "signup",
    });
    const csp = challengeCsp(descriptor, "n");
    expect(sources(csp, "script-src")).toEqual([
      "'nonce-n'",
      "https://www.google.com",
      "https://www.google.com/recaptcha/",
      "https://www.gstatic.com/recaptcha/",
    ]);
    expect(sources(csp, "frame-src")).toEqual([
      "https://www.google.com/recaptcha/",
      "https://recaptcha.google.com/recaptcha/",
    ]);
    const page = await challengePage(descriptor, {
      action: "/__bun-security/challenge",
      returnTo: "/",
      title: "Checking",
      status: 403,
    }).text();
    expect(page).toContain("window.bunSecurityRecaptcha");
    const plain = await provider().issue(CONTEXT);
    expect(plain.script).toContain('{ action: "challenge" }');
  });

  it("renders a checkbox key's widget, with its action, and an invisible key's", async () => {
    const checkbox = await provider({
      size: "compact",
      action: "login",
    }).issue(CONTEXT);
    expect(checkbox.scripts).toEqual([
      "https://www.google.com/recaptcha/enterprise.js",
    ]);
    expect(checkbox.html).toBe(
      '<div class="g-recaptcha" data-sitekey="site" data-size="compact" data-action="login" data-callback="bunSecuritySolved"></div>',
    );
    expect(checkbox.script).toBeUndefined();
    const normal = await provider({ size: "normal" }).issue(CONTEXT);
    expect(normal.html).toBe(
      '<div class="g-recaptcha" data-sitekey="site" data-callback="bunSecuritySolved"></div>',
    );
    const invisible = await provider({ size: "invisible" }).issue(CONTEXT);
    expect(invisible.scripts).toEqual([
      "https://www.google.com/recaptcha/enterprise.js?onload=bunSecurityRecaptcha",
    ]);
    expect(invisible.html).toContain('data-size="invisible"');
    expect(invisible.script).toContain("grecaptcha.enterprise.execute()");
  });
});
