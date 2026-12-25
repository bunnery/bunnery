/**
 * The CAPTCHA screens against @bunnery/security: every rule the tab's
 * model writes is one the policy's own validation takes, what the model
 * refuses the validation refuses too, the token settings likewise, and the
 * analytics panel's score buckets are the recorder's. Each has a negative
 * control.
 */
import type { CaptchaRuleForm } from "../../../app/security/screens/policies/captcha/model";
import { describe, expect, it } from "bun:test";
import { securityPolicySchema } from "@bunnery/security";
import { newMatch } from "../../../app/security/screens/rules/conditionModel";
import { CAPTCHA_SCORE_BUCKETS } from "@bunnery/security/analytics";
import { SCORE_BUCKETS } from "../../../app/security/analytics/captchaBuckets";
import {
  captchaForm,
  captchaRuleJson,
  newCaptchaRule,
  tokenJson,
  tokenProblems,
} from "../../../app/security/screens/policies/captcha/model";

/** The policy's validation issues of a `captcha` section. */
async function issuesOf(captcha: unknown): Promise<string[]> {
  const result = await securityPolicySchema["~standard"].validate({ captcha });
  return "issues" in result && result.issues !== undefined
    ? result.issues.map(
        (issue) =>
          `${(issue.path ?? []).map(String).join(".")}: ${issue.message}`,
      )
    : [];
}

/** A form: a new rule with `over`. */
const form = (over: Partial<CaptchaRuleForm>): CaptchaRuleForm => ({
  ...newCaptchaRule(),
  id: "signup-captcha",
  profile: "signup",
  useWhen: false,
  provider: "turnstile",
  ...over,
});

/** The forms the model writes, each a shape of the section. */
const WRITTEN: readonly [string, Partial<CaptchaRuleForm>][] = [
  ["a profile, always", {}],
  [
    "a condition, alternatives, an action and a score",
    {
      profile: "",
      useWhen: true,
      when: { ...newMatch(), op: "prefix", value: "/signup" },
      provider: "recaptcha",
      alternatives: "pow, hcaptcha",
      action: "signup",
      minScore: "0.5",
      escalate: true,
      escalateBelow: "0.7",
      escalateTo: "pow",
    },
  ],
  [
    "after failures, by both, with a fallback and a memory",
    {
      require: "afterFailures",
      afterFailures: "3",
      window: "15m",
      forDuration: "1h 30m",
      by: "both",
      onUnavailable: "fallback",
      fallback: "pow",
      remember: "10m",
      mode: "dryRun",
      locked: true,
    },
  ],
  [
    "on risk, open on an outage",
    { require: "onRisk", riskAt: "60", onUnavailable: "open" },
  ],
  ["instead of a challenge, off", { require: "onChallenge", mode: "off" }],
];

describe("the CAPTCHA tab's rules against the policy's validation", () => {
  for (const [name, over] of WRITTEN) {
    it(`takes what the model writes: ${name}`, async () => {
      const out = captchaRuleJson(form(over), {
        takenIds: [],
        reported: undefined,
      });
      expect("rule" in out, JSON.stringify(out)).toBe(true);
      if (!("rule" in out)) return;
      expect(await issuesOf({ rules: [out.rule] })).toEqual([]);
      // And reads it back as it was written.
      const again = captchaRuleJson(captchaForm(out.rule), {
        takenIds: [],
        reported: undefined,
      });
      expect(again).toEqual(out);
    });
  }

  /** Forms the model refuses, each with what the validation says of its JSON. */
  const REFUSED: readonly [string, Partial<CaptchaRuleForm>, unknown][] = [
    ["an id starting with -", { id: "-x" }, { id: "-x" }],
    ["neither profile nor condition", { profile: "" }, { profile: undefined }],
    ["a score above 1", { minScore: "1.5" }, { minScore: 1.5 }],
    ["a bad action", { action: "sign up" }, { action: "sign up" }],
    [
      "six providers",
      { alternatives: "a, b, c, d, e" },
      { provider: ["turnstile", "a", "b", "c", "d", "e"] },
    ],
    [
      "an escalation at the score",
      {
        minScore: "0.5",
        escalate: true,
        escalateBelow: "0.5",
        escalateTo: "pow",
      },
      { minScore: 0.5, escalate: { below: 0.5, to: "pow" } },
    ],
    [
      "1001 failures",
      { require: "afterFailures", afterFailures: "1001" },
      {
        require: {
          afterFailures: 1001,
          window: "15m",
          by: "address",
          for: "15m",
        },
      },
    ],
    [
      "a 31-day window",
      { require: "afterFailures", window: "31d" },
      {
        require: { afterFailures: 3, window: "31d", by: "address", for: "15m" },
      },
    ],
    [
      "a risk of 0",
      { require: "onRisk", riskAt: "0" },
      { require: "onRisk", riskAt: 0 },
    ],
    [
      "remembered for half a second",
      { remember: "500ms" },
      { remember: "500ms" },
    ],
  ];
  for (const [name, over, json] of REFUSED) {
    it(`refuses what the policy refuses: ${name}`, async () => {
      const out = captchaRuleJson(form(over), {
        takenIds: [],
        reported: undefined,
      });
      expect("problems" in out, name).toBe(true);
      const base = {
        id: "signup-captcha",
        profile: "signup",
        provider: "turnstile",
      };
      const rule = { ...base, ...(json as object) };
      expect(await issuesOf({ rules: [rule] }), name).not.toEqual([]);
    });
  }

  it("negative control: the validation is not refusing everything", async () => {
    expect(
      await issuesOf({
        rules: [{ id: "x", profile: "signup", provider: "turnstile" }],
      }),
    ).toEqual([]);
    expect(
      await issuesOf({ rules: [{ id: "x", provider: "turnstile" }] }),
    ).not.toEqual([]);
  });

  it("the token settings: what the model writes the policy takes, and what it refuses the policy refuses", async () => {
    const good = {
      header: "x-captcha",
      headerOff: false,
      field: false,
      jsonField: "captcha.token",
      jsonOff: false,
    };
    expect(tokenProblems(good)).toEqual({});
    expect(await issuesOf({ token: tokenJson(good) })).toEqual([]);
    expect(
      await issuesOf({
        token: tokenJson({ ...good, headerOff: true, jsonOff: true }),
      }),
    ).toEqual([]);
    const bad = { ...good, header: "X Captcha", jsonField: "a b" };
    expect(Object.keys(tokenProblems(bad)).sort()).toEqual([
      "header",
      "jsonField",
    ]);
    expect(
      await issuesOf({ token: { header: "X Captcha", jsonField: "a b" } }),
    ).toHaveLength(2);
  });
});

describe("the analytics panel's score buckets", () => {
  it("are the recorder's", () => {
    expect([...SCORE_BUCKETS]).toEqual([...CAPTCHA_SCORE_BUCKETS]);
  });

  it("negative control: one bucket off is told apart", () => {
    expect([...SCORE_BUCKETS.slice(0, -1), "1"]).not.toEqual([
      ...CAPTCHA_SCORE_BUCKETS,
    ]);
  });
});
