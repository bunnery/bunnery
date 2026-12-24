/**
 * The hosted CAPTCHAs' assessment: one shape for every outcome, the
 * providers' error codes sorted into rejected, unavailable and
 * misconfigured, the bounded read of an answer, the replay cache (local
 * and shared), test keys and test mode, Turnstile's retry and customer
 * data, and hCaptcha Enterprise's inverted score. Every verifier is a fake:
 * no call leaves the machine.
 */
import { ConfigError, createTestLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { hcaptcha, turnstile } from "../../lib/challenge/captcha";
import type { VerifyFetch } from "../../lib/challenge/captcha";
import {
  altcha,
  powChallenge,
  solvePowChallenge,
} from "../../lib/challenge/pow";
import type { PowChallengeData } from "../../lib/challenge/pow";
import type {
  CaptchaAssessment,
  ChallengeContext,
} from "../../lib/challenge/types";

const CONTEXT: ChallengeContext = {
  client: "203.0.113.10",
  risk: 0,
  hostname: "app.test",
};

/** The fields every assessment has, whatever the outcome. */
const FIELDS = [
  "action",
  "codes",
  "detail",
  "hostname",
  "ok",
  "provider",
  "reason",
  "score",
  "testKey",
  "unavailable",
];

/** A posted verification, as the fake saw it. */
interface Posted {
  form: Record<string, string>;
}

/** A fake verifier answering each call from `answers` in turn (the last repeats). */
function scripted(...answers: (unknown | Error | Response)[]) {
  const posted: Posted[] = [];
  const fetch: VerifyFetch = (_url, init) => {
    posted.push({ form: Object.fromEntries(init.body) });
    const answer = answers[Math.min(posted.length - 1, answers.length - 1)];
    if (answer instanceof Error) return Promise.reject(answer);
    if (answer instanceof Response) return Promise.resolve(answer);
    return Promise.resolve(Response.json(answer));
  };
  return { fetch, posted };
}

const GOOD = { success: true, hostname: "app.test" };

/** A Turnstile with a fake verifier. */
function turnstileWith(fake: { fetch: VerifyFetch }, extra = {}) {
  return turnstile({ siteKey: "k", secret: "s", fetch: fake.fetch, ...extra });
}

const savedEnv = process.env.NODE_ENV;
afterEach(() => {
  process.env.NODE_ENV = savedEnv;
});

describe("one shape for every outcome", () => {
  it("passes with every field set, the answer's host and action read", async () => {
    const fake = scripted({ ...GOOD, action: "login" });
    const assessment = await turnstileWith(fake).assess(
      "t1",
      { action: "login" },
      CONTEXT,
    );
    expect(Object.keys(assessment).sort()).toEqual(FIELDS);
    expect(assessment).toEqual({
      ok: true,
      provider: "turnstile",
      score: undefined,
      action: "login",
      hostname: "app.test",
      codes: [],
      reason: undefined,
      detail: undefined,
      unavailable: false,
      testKey: false,
    });
  });

  it.each([
    ["missing", "", GOOD],
    ["oversized", "x".repeat(2049), GOOD],
    [
      "rejected",
      "t",
      { success: false, "error-codes": ["invalid-input-response"] },
    ],
    ["host", "t", { success: true, hostname: "evil.test" }],
    ["unavailable", "t", new Error("ECONNRESET")],
  ] as const)("fails %s with the same keys", async (reason, token, answer) => {
    const assessment = await turnstileWith(scripted(answer)).assess(
      token,
      {},
      CONTEXT,
    );
    expect(Object.keys(assessment).sort()).toEqual(FIELDS);
    expect(assessment.ok).toBe(false);
    expect(assessment.reason).toBe(reason);
    expect(typeof assessment.detail).toBe("string");
  });

  it("refuses an oversized token unsent: Turnstile at 2048, hCaptcha at 4096", async () => {
    const fake = scripted(GOOD);
    expect(
      (await turnstileWith(fake).assess("x".repeat(2048), {}, CONTEXT)).ok,
    ).toBe(true);
    expect(
      (await turnstileWith(fake).assess("y".repeat(2049), {}, CONTEXT)).reason,
    ).toBe("oversized");
    const hc = hcaptcha({ siteKey: "k", secret: "s", fetch: fake.fetch });
    expect((await hc.assess("z".repeat(4096), {}, CONTEXT)).ok).toBe(true);
    expect((await hc.assess("w".repeat(4097), {}, CONTEXT)).reason).toBe(
      "oversized",
    );
    expect(fake.posted).toHaveLength(2);
  });
});

describe("the providers' error codes", () => {
  it.each([
    ["invalid-input-secret", "misconfigured"],
    ["missing-input-secret", "misconfigured"],
    ["sitekey-secret-mismatch", "misconfigured"],
    ["invalid-widget-id", "misconfigured"],
    ["bad-request", "misconfigured"],
    ["internal-error", "unavailable"],
    ["timeout-or-duplicate", "rejected"],
    ["invalid-input-response", "rejected"],
    ["already-seen-response", "rejected"],
  ] as const)("%s is %s", async (code, reason) => {
    const provider = hcaptcha({
      siteKey: "k",
      secret: "s",
      fetch: scripted({ success: false, "error-codes": [code] }).fetch,
    });
    const assessment = await provider.assess("t", {}, CONTEXT);
    expect(assessment.reason).toBe(reason);
    expect(assessment.codes).toEqual([code]);
    expect(assessment.unavailable).toBe(reason !== "rejected");
  });

  it("a 5xx is unavailable, a 4xx misconfigured, a network error and a timeout unavailable", async () => {
    const at = async (answer: unknown | Error | Response, extra = {}) =>
      (
        await hcaptcha({
          siteKey: "k",
          secret: "s",
          fetch: scripted(answer).fetch,
          ...extra,
        }).assess("t", {}, CONTEXT)
      ).reason;
    expect(await at(new Response("", { status: 503 }))).toBe("unavailable");
    expect(await at(new Response("", { status: 403 }))).toBe("misconfigured");
    expect(await at(new Error("ECONNREFUSED"))).toBe("unavailable");
    const hang = hcaptcha({
      siteKey: "k",
      secret: "s",
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    });
    const timedOut = await hang.assess("t", {}, CONTEXT);
    expect(timedOut.reason).toBe("unavailable");
    expect(timedOut.unavailable).toBe(true);
  });
});

describe("the bounded read of an answer", () => {
  it("refuses an answer over 64 KiB, by its length or as it streams", async () => {
    const big = JSON.stringify({ ...GOOD, pad: "x".repeat(70_000) });
    const declared = await turnstileWith(
      scripted(new Response(big, { headers: { "content-length": "70100" } })),
    ).assess("t", {}, CONTEXT);
    expect(declared.reason).toBe("unavailable");
    expect(declared.detail).toBe("verification failed: answer too large");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode("x".repeat(16_384));
        for (let i = 0; i < 5; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    // hCaptcha: no retry, so the one streamed answer is read once.
    const streamed = await hcaptcha({
      siteKey: "k",
      secret: "s",
      fetch: scripted(new Response(stream)).fetch,
    }).assess("t", {}, CONTEXT);
    expect(streamed.detail).toBe("verification failed: answer too large");
  });

  it("refuses an answer that is not a JSON object", async () => {
    for (const body of ["[1]", "null", "not json", ""]) {
      const assessment = await turnstileWith(
        scripted(new Response(body), new Response(body)),
      ).assess("t", {}, CONTEXT);
      expect(assessment.reason, body).toBe("unavailable");
    }
  });
});

describe("the replay cache", () => {
  it("judges a token once: the second is a replay, never posted", async () => {
    const fake = scripted(GOOD);
    const provider = turnstileWith(fake);
    expect((await provider.assess("same", {}, CONTEXT)).ok).toBe(true);
    const again = await provider.assess("same", {}, CONTEXT);
    expect(again.reason).toBe("replayed");
    expect(fake.posted).toHaveLength(1);
    // The interstitial's verify shares the cache.
    expect(await provider.verify("same", CONTEXT)).toEqual({
      ok: false,
      reason: "replayed token",
    });
  });

  it("counts a concurrent verification of the same token as a replay", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const provider = turnstile({
      siteKey: "k",
      secret: "s",
      fetch: async () => {
        calls++;
        await gate;
        return Response.json(GOOD);
      },
    });
    const first = provider.assess("dup", {}, CONTEXT);
    const second = provider.assess("dup", {}, CONTEXT);
    await Bun.sleep(5);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.ok).toBe(true);
    expect(b.reason).toBe("replayed");
    expect(calls).toBe(1);
  });

  it("forgets a token the provider could not judge, so it can be sent again", async () => {
    const fake = scripted(
      new Error("ECONNRESET"),
      new Error("ECONNRESET"),
      GOOD,
    );
    const provider = turnstileWith(fake);
    expect((await provider.assess("retry-me", {}, CONTEXT)).reason).toBe(
      "unavailable",
    );
    expect((await provider.assess("retry-me", {}, CONTEXT)).ok).toBe(true);
  });

  it("keeps a token the provider refused", async () => {
    const fake = scripted({
      success: false,
      "error-codes": ["invalid-input-response"],
    });
    const provider = turnstileWith(fake);
    expect((await provider.assess("bad", {}, CONTEXT)).reason).toBe("rejected");
    expect((await provider.assess("bad", {}, CONTEXT)).reason).toBe("replayed");
  });

  it("remembers a token for its lifetime only", async () => {
    let time = 1_000_000;
    const fake = scripted(GOOD);
    const provider = turnstileWith(fake, { now: () => time });
    await provider.assess("old", {}, CONTEXT);
    time += 299_000;
    expect((await provider.assess("old", {}, CONTEXT)).reason).toBe("replayed");
    time += 2000;
    expect((await provider.assess("old", {}, CONTEXT)).ok).toBe(true);
  });

  it("shares single use across processes through the store, and decides alone when it fails", async () => {
    const counts = new Map<string, number>();
    const keys: string[] = [];
    const store = {
      increment: async (key: string, by: number) => {
        keys.push(key);
        const value = (counts.get(key) ?? 0) + by;
        counts.set(key, value);
        return value;
      },
    };
    const one = turnstileWith(scripted(GOOD), { store });
    const two = turnstileWith(scripted(GOOD), { store });
    expect((await one.assess("shared", {}, CONTEXT)).ok).toBe(true);
    expect((await two.assess("shared", {}, CONTEXT)).reason).toBe("replayed");
    expect(keys[0]).toMatch(/^captcha:turnstile:[0-9a-f]{32}$/);
    // The token never reaches the store, only its hash.
    expect(keys.join()).not.toContain("shared");

    const broken = turnstileWith(scripted(GOOD), {
      store: { increment: () => Promise.reject(new Error("down")) },
    });
    expect((await broken.assess("x", {}, CONTEXT)).ok).toBe(true);
    expect((await broken.assess("x", {}, CONTEXT)).reason).toBe("replayed");
    const slow = turnstileWith(scripted(GOOD), {
      store: { increment: () => new Promise<number>(() => undefined) },
      storeTimeoutMs: 10,
    });
    expect((await slow.assess("y", {}, CONTEXT)).ok).toBe(true);
  });
});

describe("test keys and test mode", () => {
  const TURNSTILE_TEST = {
    challenge_ts: "2026-12-23T11:34:40.937Z",
    "error-codes": [],
    hostname: "example.com",
    metadata: { result_with_testing_key: true },
    success: true,
  };
  const HCAPTCHA_TEST = {
    success: true,
    credit: false,
    hostname: "dummy-key-pass",
  };
  const T_SECRET = "1x0000000000000000000000000000000AA";
  const H_SECRET = "0x0000000000000000000000000000000000000000";

  it("refuses a test key's answer outside test mode, and logs it once", async () => {
    const { logger, events } = createTestLogger();
    const provider = turnstile({
      siteKey: "1x00000000000000000000AA",
      secret: T_SECRET,
      logger,
      fetch: scripted(TURNSTILE_TEST).fetch,
    });
    const first = await provider.assess("a", {}, CONTEXT);
    expect(first.reason).toBe("test-key");
    expect(first.testKey).toBe(true);
    await provider.assess("b", {}, CONTEXT);
    expect(events).toHaveLength(1);
    expect(events[0]!.level).toBe("error");
    expect(events[0]!.message).toBe(
      "@bunnery/security: turnstile() refused a token answered by Turnstile's published test key, outside test mode. Set testMode: true in tests; in production, use your real secret.",
    );
  });

  it("tells a test answer by its marker, even under another secret", async () => {
    const provider = turnstile({
      siteKey: "k",
      secret: "real-looking-secret",
      logger: () => undefined,
      fetch: scripted(TURNSTILE_TEST).fetch,
    });
    expect((await provider.assess("t", {}, CONTEXT)).reason).toBe("test-key");
  });

  it("passes the test keys in test mode, on their fixed host, marked", async () => {
    const ts = turnstile({
      siteKey: "1x00000000000000000000AA",
      secret: T_SECRET,
      testMode: true,
      fetch: scripted(TURNSTILE_TEST).fetch,
    });
    const passed = await ts.assess("XXXX.DUMMY.TOKEN.XXXX", {}, CONTEXT);
    expect(passed.ok).toBe(true);
    expect(passed.testKey).toBe(true);
    const hc = hcaptcha({
      siteKey: "10000000-ffff-ffff-ffff-000000000001",
      secret: H_SECRET,
      fetch: scripted(HCAPTCHA_TEST).fetch,
    });
    // Test mode from the check's expectations works as well.
    expect((await hc.assess("t", { testMode: true }, CONTEXT)).ok).toBe(true);
  });

  it("accepts the test host only from a test key: a real key's answer naming it is refused", async () => {
    const provider = turnstile({
      siteKey: "k",
      secret: "real-secret",
      testMode: true,
      fetch: scripted({ success: true, hostname: "example.com" }).fetch,
    });
    const assessment = await provider.assess("t", {}, CONTEXT);
    expect(assessment.reason).toBe("host");
    expect(assessment.testKey).toBe(false);
  });

  it("refuses a test secret under NODE_ENV=production unless testMode is set", () => {
    process.env.NODE_ENV = "production";
    expect(() => turnstile({ siteKey: "k", secret: T_SECRET })).toThrow(
      "turnstile(): secret is Turnstile's published test secret, which passes every token; use your real secret in production, or set testMode: true",
    );
    expect(() => hcaptcha({ siteKey: "k", secret: H_SECRET })).toThrow(
      ConfigError,
    );
    expect(() =>
      turnstile({ siteKey: "k", secret: T_SECRET, testMode: true }),
    ).not.toThrow();
    expect(() => turnstile({ siteKey: "k", secret: "real" })).not.toThrow();
    process.env.NODE_ENV = "test";
    expect(() => turnstile({ siteKey: "k", secret: T_SECRET })).not.toThrow();
  });
});

describe("Turnstile's retry and customer data", () => {
  it("retries once with the same idempotency key when the provider could not judge", async () => {
    for (const first of [
      new Error("ECONNRESET"),
      new Response("", { status: 502 }),
      { success: false, "error-codes": ["internal-error"] },
    ]) {
      const fake = scripted(first, GOOD);
      expect((await turnstileWith(fake).assess("t", {}, CONTEXT)).ok).toBe(
        true,
      );
      expect(fake.posted).toHaveLength(2);
      const [a, b] = fake.posted;
      expect(a!.form.idempotency_key).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(b!.form.idempotency_key).toBe(a!.form.idempotency_key);
    }
  });

  it("does not retry a refusal, a misconfiguration or twice", async () => {
    for (const [answers, posts] of [
      [[{ success: false, "error-codes": ["timeout-or-duplicate"] }], 1],
      [[{ success: false, "error-codes": ["invalid-input-secret"] }], 1],
      [[new Error("a"), new Error("b"), GOOD], 2],
    ] as const) {
      const fake = scripted(...answers);
      const assessment = await turnstileWith(fake).assess("t", {}, CONTEXT);
      expect(assessment.ok).toBe(false);
      expect(fake.posted).toHaveLength(posts);
    }
  });

  it("hCaptcha neither retries nor sends an idempotency key", async () => {
    const fake = scripted(new Error("down"), GOOD);
    const provider = hcaptcha({ siteKey: "k", secret: "s", fetch: fake.fetch });
    expect((await provider.assess("t", {}, CONTEXT)).reason).toBe(
      "unavailable",
    );
    expect(fake.posted).toHaveLength(1);
    expect(fake.posted[0]!.form.idempotency_key).toBeUndefined();
  });

  it("checks the customer data a check expects", async () => {
    const fake = scripted({ ...GOOD, cdata: "session-42" });
    const provider = turnstileWith(fake);
    expect(
      (await provider.assess("a", { cdata: "session-42" }, CONTEXT)).ok,
    ).toBe(true);
    const other = await provider.assess("b", { cdata: "session-7" }, CONTEXT);
    expect(other.reason).toBe("cdata");
  });
});

describe("expectations", () => {
  it("a check's hostnames and action win over the provider's", async () => {
    const provider = turnstileWith(
      scripted({ success: true, hostname: "b.test", action: "signup" }),
      { hostnames: ["a.test"], action: "login" },
    );
    expect((await provider.assess("1", {}, CONTEXT)).reason).toBe("host");
    expect(
      (await provider.assess("2", { hostnames: ["b.test"] }, CONTEXT)).reason,
    ).toBe("action");
    expect(
      (
        await provider.assess(
          "3",
          { hostnames: ["b.test"], action: "signup" },
          CONTEXT,
        )
      ).ok,
    ).toBe(true);
  });

  it("sends the client's address unless sendClientIp is false", async () => {
    const on = scripted(GOOD);
    await turnstileWith(on).assess("t", {}, CONTEXT);
    expect(on.posted[0]!.form.remoteip).toBe("203.0.113.10");
    const off = scripted(GOOD);
    await turnstileWith(off, { sendClientIp: false }).assess("t", {}, CONTEXT);
    expect(off.posted[0]!.form.remoteip).toBeUndefined();
  });

  it("refuses bad numbers at construction", () => {
    for (const extra of [
      { timeoutMs: 0 },
      { storeTimeoutMs: -1 },
      { maxReplay: 1.5 },
    ]) {
      expect(() => turnstile({ siteKey: "k", secret: "s", ...extra })).toThrow(
        ConfigError,
      );
    }
    expect(() =>
      turnstile({ siteKey: "k", secret: "s", timeoutMs: 0 }),
    ).toThrow("turnstile(): timeoutMs must be a positive whole number; got 0");
  });
});

describe("hCaptcha Enterprise's score", () => {
  /** An hCaptcha answering `score` as its risk. */
  const withRisk = (risk: unknown) =>
    hcaptcha({
      siteKey: "k",
      secret: "s",
      fetch: scripted({ ...GOOD, score: risk }).fetch,
    });

  it("inverts the risk score: 0 safe is 1, 1 a bot is 0", async () => {
    const assessment = await withRisk(0.2).assess("t", {}, CONTEXT);
    expect(assessment.score).toBeCloseTo(0.8, 10);
    expect((await withRisk(0).assess("t", {}, CONTEXT)).score).toBe(1);
    expect((await withRisk(1).assess("t", {}, CONTEXT)).score).toBe(0);
    expect((await withRisk("0.1").assess("t", {}, CONTEXT)).score).toBe(
      undefined,
    );
    expect((await withRisk(7).assess("t", {}, CONTEXT)).score).toBe(undefined);
  });

  it("checks minScore on the common scale, and refuses an answer without a score", async () => {
    expect(
      (await withRisk(0.3).assess("t", { minScore: 0.7 }, CONTEXT)).ok,
    ).toBe(true);
    const risky = await withRisk(0.5).assess("t", { minScore: 0.7 }, CONTEXT);
    expect(risky.reason).toBe("score");
    expect(risky.detail).toBe("score 0.5 under 0.7");
    const free = await withRisk(undefined).assess(
      "t",
      { minScore: 0.7 },
      CONTEXT,
    );
    expect(free.reason).toBe("score");
    expect(free.detail).toBe("no score in the answer");
    // Without minScore, a scoreless answer passes.
    expect((await withRisk(undefined).assess("t", {}, CONTEXT)).ok).toBe(true);
  });
});

describe("the proof of work's assessment", () => {
  const SECRET = "p".repeat(32);

  it("passes a solved challenge once, refuses a replay and garbage", async () => {
    const provider = powChallenge({ secret: SECRET, maxNumber: 200 });
    const descriptor = await provider.issue(CONTEXT);
    const answer = solvePowChallenge(descriptor.data as PowChallengeData)!;
    const passed: CaptchaAssessment = await provider.assess(
      answer,
      {},
      CONTEXT,
    );
    expect(Object.keys(passed).sort()).toEqual(FIELDS);
    expect(passed.ok).toBe(true);
    expect(passed.provider).toBe("pow");
    expect((await provider.assess(answer, {}, CONTEXT)).reason).toBe(
      "replayed",
    );
    expect((await provider.assess("garbage", {}, CONTEXT)).reason).toBe(
      "rejected",
    );
    expect((await provider.assess("", {}, CONTEXT)).reason).toBe("missing");
    expect(provider.answers.tokenLifetimeMs).toBe(300_000);
  });

  it("is also named altcha", () => {
    expect(altcha).toBe(powChallenge);
  });
});
