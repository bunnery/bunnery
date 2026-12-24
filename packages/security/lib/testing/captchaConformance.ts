/**
 * `runCaptchaProviderConformance`: the contract every hosted CAPTCHA
 * provider keeps, as a `bun:test` suite over {@link fakeCaptchaVerifier}.
 * A provider (one of the library's, or one's own over a protocol the fake
 * speaks) runs it in its own tests:
 *
 * ```ts
 * import { runCaptchaProviderConformance } from "@bunnery/security/testing";
 *
 * runCaptchaProviderConformance("turnstile", {
 *   protocol: "turnstile",
 *   make: ({ verifyUrl, timeoutMs }) => turnstile({ siteKey: "k", secret: "s", verifyUrl, timeoutMs }),
 * });
 * ```
 *
 * What it checks: a good token passes with every field of the assessment
 * set; a bad, a reused and an expired token are `rejected`; a wrong secret
 * is `misconfigured`; a 500 and a hang are `unavailable` within the
 * timeout; a token judged once is a `replayed` one the second time, never
 * posted again; another host is `host`; an over-long token is refused
 * unsent; and, where the provider's answers carry them, the score and the
 * action are checked.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { CaptchaProvider, ChallengeContext } from "../challenge/types";
import { fakeCaptchaVerifier } from "./captcha";
import type { FakeCaptchaProtocol, FakeCaptchaVerifier } from "./captcha";

/** What the kit hands a provider factory. */
export interface CaptchaConformanceTarget {
  /** The fake's verify URL for the provider's protocol. */
  readonly verifyUrl: string;
  /** The timeout to build the provider with, in ms (short, for the hang case). */
  readonly timeoutMs: number;
}

/** Options for {@link runCaptchaProviderConformance}. */
export interface CaptchaConformanceOptions {
  /** The verify protocol the provider speaks. */
  readonly protocol: FakeCaptchaProtocol;
  /** Builds a fresh provider against the fake, once per case. */
  readonly make: (target: CaptchaConformanceTarget) => CaptchaProvider;
  /** The provider's id, as its assessments name it. Default the suite's name. */
  readonly id?: string;
}

/** The fields every assessment carries. */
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

/** The request every case judges a token for. */
const CONTEXT: ChallengeContext = {
  client: "203.0.113.10",
  risk: 0,
  hostname: "localhost",
};

/** Registers the conformance suite for one provider. */
export function runCaptchaProviderConformance(
  name: string,
  options: CaptchaConformanceOptions,
): void {
  const id = options.id ?? name;
  describe(`CAPTCHA provider conformance: ${name}`, () => {
    let fake: FakeCaptchaVerifier;
    const make = (timeoutMs = 2000) =>
      options.make({ verifyUrl: fake.url(options.protocol), timeoutMs });

    beforeAll(async () => {
      fake = await fakeCaptchaVerifier({
        action: "login",
        score: 0.9,
        tokens: {
          good: "pass",
          good2: "pass",
          bad: "fail",
          reused: "duplicate",
          old: "expired",
          secret: "bad-secret",
          boom: "500",
          slow: "hang",
          elsewhere: { hostname: "evil.test" },
          person: { score: 0.9 },
          bot: { score: 0.1 },
          signup: { action: "signup" },
        },
      });
    });
    afterAll(() => fake.close());

    test("passes a good token, every field of the assessment set", async () => {
      const assessment = await make().assess("good", {}, CONTEXT);
      expect(Object.keys(assessment).sort()).toEqual(FIELDS);
      expect(assessment.ok).toBe(true);
      expect(assessment.provider).toBe(id);
      expect(assessment.reason).toBeUndefined();
      expect(assessment.unavailable).toBe(false);
      expect(assessment.hostname).toBe("localhost");
    });

    test("rejects a bad, a reused and an expired token", async () => {
      for (const token of ["bad", "reused", "old"]) {
        const assessment = await make().assess(token, {}, CONTEXT);
        expect(assessment.reason, token).toBe("rejected");
        expect(assessment.unavailable, token).toBe(false);
        expect(assessment.codes.length, token).toBeGreaterThan(0);
      }
    });

    test("calls a wrong secret misconfigured, a 500 and a hang unavailable", async () => {
      const secret = await make().assess("secret", {}, CONTEXT);
      expect(secret.reason).toBe("misconfigured");
      expect(secret.unavailable).toBe(true);
      expect((await make().assess("boom", {}, CONTEXT)).reason).toBe(
        "unavailable",
      );
      const started = performance.now();
      const slow = await make(100).assess("slow", {}, CONTEXT);
      expect(slow.reason).toBe("unavailable");
      expect(performance.now() - started).toBeLessThan(1500);
    });

    test("judges a token once: the second time is a replay, never posted", async () => {
      const provider = make();
      expect((await provider.assess("good2", {}, CONTEXT)).ok).toBe(true);
      const before = fake.calls.length;
      expect((await provider.assess("good2", {}, CONTEXT)).reason).toBe(
        "replayed",
      );
      expect(fake.calls.length).toBe(before);
    });

    test("refuses a token solved on another host", async () => {
      expect((await make().assess("elsewhere", {}, CONTEXT)).reason).toBe(
        "host",
      );
    });

    test("refuses an over-long token unsent", async () => {
      const provider = make();
      const before = fake.calls.length;
      const token = "x".repeat(provider.answers.maxTokenLength + 1);
      expect((await provider.assess(token, {}, CONTEXT)).reason).toBe(
        "oversized",
      );
      expect(fake.calls.length).toBe(before);
    });

    test("checks the score where its answers carry one", async () => {
      const provider = make();
      if (!provider.answers.score) {
        expect(
          (await provider.assess("person", { minScore: 0.5 }, CONTEXT)).reason,
        ).toBe("score");
        return;
      }
      const person = await provider.assess(
        "person",
        { minScore: 0.5 },
        CONTEXT,
      );
      expect(person.ok).toBe(true);
      expect(person.score).toBeCloseTo(0.9, 6);
      const bot = await provider.assess("bot", { minScore: 0.5 }, CONTEXT);
      expect(bot.reason).toBe("score");
      expect(bot.score).toBeCloseTo(0.1, 6);
    });

    test("checks the action where its answers name one", async () => {
      const provider = make();
      if (!provider.answers.action) return;
      expect(
        (await provider.assess("signup", { action: "login" }, CONTEXT)).reason,
      ).toBe("action");
    });
  });
}
