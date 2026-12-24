/**
 * The policy's `captcha` section: every problem the validator finds, with
 * its path, and what the engine refuses once it knows the providers.
 */
import { describe, expect, it } from "bun:test";
import { ConfigError } from "@bunnery/common";
import { validateCaptcha } from "../../lib/captcha/schema";
import { captchaProviders } from "../../lib/captcha/providers";
import { hcaptcha, turnstile } from "../../lib/challenge/captcha";
import { recaptcha } from "../../lib/challenge/recaptcha";
import { compilePolicy, createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";

/** The messages at each path. */
function issues(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of validateCaptcha(value)) {
    out[issue.path.join(".")] = issue.message;
  }
  return out;
}

const RULE = {
  id: "login",
  when: { path: { equals: "/login" } },
  provider: "turnstile",
};

describe("validateCaptcha", () => {
  it("takes a sound section, and none", () => {
    expect(validateCaptcha(undefined)).toEqual([]);
    expect(
      validateCaptcha({
        rules: [
          {
            ...RULE,
            action: "login",
            remember: "10m",
            mode: "dryRun",
            locked: true,
          },
          {
            id: "signup",
            profile: "signup",
            provider: "v3",
            minScore: 0.7,
            require: "always",
          },
        ],
        token: { header: "x-token", field: false, jsonField: false },
      }),
    ).toEqual([]);
  });

  it("refuses each bad key with its path", () => {
    const found = issues({
      rules: [
        {
          id: "-bad",
          when: { nope: 1 },
          profile: "has space",
          provider: "",
          action: "log in",
          minScore: 2,
          require: "sometimes",
          remember: 600,
          mode: "loud",
          locked: "yes",
          extra: 1,
        },
      ],
      token: { header: "Bad Header", field: "yes", jsonField: "a b", other: 1 },
      more: 1,
    });
    expect(Object.keys(found).sort()).toEqual(
      [
        "captcha.more",
        "captcha.rules.0.action",
        "captcha.rules.0.extra",
        "captcha.rules.0.id",
        "captcha.rules.0.locked",
        "captcha.rules.0.minScore",
        "captcha.rules.0.mode",
        "captcha.rules.0.profile",
        "captcha.rules.0.provider",
        "captcha.rules.0.remember",
        "captcha.rules.0.require",
        "captcha.rules.0.when",
        "captcha.token.field",
        "captcha.token.header",
        "captcha.token.jsonField",
        "captcha.token.other",
      ].sort(),
    );
    expect(found["captcha.rules.0.remember"]).toContain('"600s"');
  });

  it("refuses a rule with neither when nor profile, and a duplicate id", () => {
    const found = issues({
      rules: [
        { id: "a", provider: "turnstile" },
        { ...RULE, id: "b" },
        { ...RULE, id: "b" },
      ],
    });
    expect(found["captcha.rules.0"]).toContain("needs when or profile");
    expect(found["captcha.rules.2.id"]).toContain(
      "duplicates the id of captcha.rules[1]",
    );
  });

  it("refuses a remember outside a second to 30 days", () => {
    expect(
      issues({ rules: [{ ...RULE, remember: "500ms" }] })[
        "captcha.rules.0.remember"
      ],
    ).toBe("must be from a second to 30 days");
    expect(
      issues({ rules: [{ ...RULE, remember: "31d" }] })[
        "captcha.rules.0.remember"
      ],
    ).toBe("must be from a second to 30 days");
  });

  it("is part of the policy's validation", () => {
    expect(() =>
      compilePolicy({
        captcha: { rules: [{ id: "x", provider: "p" }] },
      }),
    ).toThrow(/needs when or profile/);
  });
});

describe("the engine against its providers", () => {
  const providers = () =>
    captchaProviders({
      turnstile: turnstile({ siteKey: "k", secret: "s" }),
      hcaptcha: hcaptcha({ siteKey: "k", secret: "s" }),
      v3: recaptcha({ version: 3, siteKey: "k", secret: "s" }),
    });
  const policy = (rule: Record<string, unknown>): SecurityPolicy => ({
    captcha: { rules: [{ ...RULE, ...rule }] },
  });

  it("refuses CAPTCHA rules without providers, naming the option", () => {
    expect(() =>
      createSecurity({ policy: policy({}), logger: () => {} }),
    ).toThrow(
      "createSecurity(): the policy has CAPTCHA rules, which need providers: pass createSecurity's captcha (captchaProviders() from @bunnery/security/challenge)",
    );
    // A rule that is off needs none.
    createSecurity({
      policy: policy({ mode: "off" }),
      logger: () => {},
    }).close();
  });

  it("refuses an unknown provider, minScore without a score, action without one, remember without a key", () => {
    const attempt = (rule: Record<string, unknown>) => {
      try {
        createSecurity({
          policy: policy(rule),
          captcha: providers(),
          logger: () => {},
        }).close();
        return undefined;
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
    };
    expect(attempt({ provider: "nope" })).toContain(
      'captcha.rules[0] (login): provider "nope" is not registered (captchaProviders() has turnstile, hcaptcha, v3)',
    );
    expect(attempt({ minScore: 0.5 })).toContain(
      "minScore needs a provider whose answers carry a score; turnstile answers none",
    );
    expect(attempt({ provider: "hcaptcha", action: "login" })).toContain(
      "action needs a provider whose answers name one; hcaptcha answers none",
    );
    expect(attempt({ remember: "10m" })).toContain(
      "remember needs a key to sign the pass: pass captchaProviders()'s secret, or createSecurity's challenge",
    );
    expect(
      attempt({ provider: "v3", minScore: 0.5, action: "login" }),
    ).toBeUndefined();
  });

  it("refuses the same at load(), keeping the old policy", () => {
    const security = createSecurity({
      policy: {},
      captcha: providers(),
      logger: () => {},
    });
    const before = security.policy;
    expect(() => security.load(policy({ provider: "nope" }))).toThrow(
      /^load\(\): the policy's CAPTCHA rules/,
    );
    expect(security.policy).toBe(before);
    security.close();
  });
});

describe("captchaProviders()", () => {
  const t = turnstile({ siteKey: "k", secret: "s" });
  it("refuses no provider, a bad name, a non-provider and bad options", () => {
    expect(() => captchaProviders({})).toThrow(
      "captchaProviders(): register at least one provider",
    );
    expect(() => captchaProviders({ "a b": t })).toThrow(
      /is not a provider name/,
    );
    expect(() => captchaProviders({ x: {} as never })).toThrow(
      "captchaProviders(): x is not a CAPTCHA provider; use turnstile(), hcaptcha(), recaptcha(), altcha() or a provider with assess()",
    );
    expect(() => captchaProviders({ t }, { secret: "short" })).toThrow(
      "captchaProviders(): secret must be at least 32 characters",
    );
    expect(() => captchaProviders({ t }, { cookie: "a;b" })).toThrow(
      /cookie must be a cookie name/,
    );
    expect(() => captchaProviders({ t }, { header: "a b" })).toThrow(
      /header must be a header name/,
    );
  });

  it("keeps the providers by name, with the defaults", () => {
    const registered = captchaProviders({ t });
    expect(registered.providers.get("t")).toBe(t);
    expect(registered.cookie).toBe("bun-security-captcha");
    expect(registered.header).toBe("x-security-captcha");
    expect(registered.secret).toBeUndefined();
  });
});

describe("validateCaptcha: alternatives, outages and escalation", () => {
  const issues = (rule: Record<string, unknown>) =>
    validateCaptcha({
      rules: [{ id: "r", profile: "p", provider: "a", ...rule }],
    }).map((issue) => `${issue.path.join(".")}: ${issue.message}`);

  it("checks a list of providers", () => {
    expect(issues({ provider: ["a", "b"] })).toEqual([]);
    expect(issues({ provider: [] })).toEqual([
      "captcha.rules.0.provider: must list 1 to 5 providers; got 0",
    ]);
    expect(issues({ provider: ["a", "b", "c", "d", "e", "f"] })).toEqual([
      "captcha.rules.0.provider: must list 1 to 5 providers; got 6",
    ]);
    expect(issues({ provider: ["a", "a"] })).toEqual([
      'captcha.rules.0.provider.1: lists "a" twice',
    ]);
    expect(issues({ provider: ["a", 3] })[0]).toStartWith(
      "captcha.rules.0.provider.1: must name a provider of captchaProviders()",
    );
  });

  it("checks onUnavailable", () => {
    expect(issues({ onUnavailable: "open" })).toEqual([]);
    expect(issues({ onUnavailable: { fallback: "pow" } })).toEqual([]);
    expect(issues({ onUnavailable: "sometimes" })).toEqual([
      'captcha.rules.0.onUnavailable: must be "closed", "open" or { fallback: "<provider>" }; got "sometimes"',
    ]);
    expect(
      issues({ onUnavailable: { fallback: "pow", extra: 1 } }),
    ).toHaveLength(1);
    expect(issues({ onUnavailable: {} })[0]).toStartWith(
      "captcha.rules.0.onUnavailable.fallback: must name a provider",
    );
  });

  it("checks escalate", () => {
    expect(
      issues({ minScore: 0.3, escalate: { below: 0.7, to: "b" } }),
    ).toEqual([]);
    expect(issues({ escalate: "b" })).toEqual([
      'captcha.rules.0.escalate: must be { below, to }; got "b"',
    ]);
    expect(issues({ escalate: { below: 0, to: "b" } })).toEqual([
      "captcha.rules.0.escalate.below: must be a number above 0, at most 1; got number 0",
    ]);
    expect(
      issues({ minScore: 0.5, escalate: { below: 0.5, to: "b" } }),
    ).toEqual([
      "captcha.rules.0.escalate.below: must be above minScore (0.5), or no score would be escalated; got 0.5",
    ]);
    expect(issues({ escalate: { below: 0.5 } })[0]).toStartWith(
      "captcha.rules.0.escalate.to: must name a provider",
    );
  });
});
