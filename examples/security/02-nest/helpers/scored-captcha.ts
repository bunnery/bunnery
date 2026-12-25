/**
 * A stand-in for a scoring CAPTCHA provider (reCAPTCHA v3's shape), so the
 * example needs no account: a token is `score=<0..1>;action=<name>`, and the
 * provider can be taken down. A helper, not an example: `run-all.ts` skips
 * this folder.
 */
import type {
  CaptchaAssessment,
  CaptchaFailure,
  CaptchaProvider,
} from "@bunnery/security/challenge";

/** The form field its widget would post the token in. */
const FIELD = "scored-response";

/** The provider, and a switch that makes it stop answering. */
export function scoredCaptcha(): {
  /** The provider, for `captchaProviders()`. */
  provider: CaptchaProvider;
  /** Makes the provider answer `unavailable` (true) or judge again (false). */
  setDown: (down: boolean) => void;
} {
  let down = false;
  const outcome = (
    reason: CaptchaFailure | undefined,
    score?: number,
    action?: string,
  ): CaptchaAssessment => ({
    ok: reason === undefined,
    provider: "scored",
    score,
    action,
    hostname: undefined,
    codes: [],
    reason,
    detail: reason,
    unavailable: reason === "unavailable",
    testKey: false,
  });
  const provider: CaptchaProvider = {
    id: "scored",
    field: FIELD,
    answers: {
      score: true,
      action: true,
      cdata: false,
      maxTokenLength: 256,
      tokenLifetimeMs: 2 * 60_000,
    },
    issue: () => ({
      provider: "scored",
      field: FIELD,
      html: "<div data-scored-widget></div>",
      data: { field: FIELD },
    }),
    // Synchronous here, as a real provider's call to its service would not be.
    assess: (token, expect) => Promise.resolve(judge(token, expect)),
    verify: async (answer, context) => {
      const result = await provider.assess(answer, {}, context);
      return { ok: result.ok, reason: result.detail };
    },
  };
  /** Reads a token: `score=0.9;action=login`. */
  function judge(
    token: string,
    expect: { action?: string; minScore?: number },
  ) {
    if (down) return outcome("unavailable");
    if (token === "") return outcome("missing");
    const parts = new URLSearchParams(token.replaceAll(";", "&"));
    const score = Number(parts.get("score"));
    const action = parts.get("action") ?? undefined;
    if (!Number.isFinite(score)) return outcome("rejected");
    if (expect.action !== undefined && action !== expect.action)
      return outcome("action", score, action);
    if (expect.minScore !== undefined && score < expect.minScore)
      return outcome("score", score, action);
    return outcome(undefined, score, action);
  }
  return {
    provider,
    setDown: (value) => {
      down = value;
    },
  };
}

/** The one scored provider the example's module registers, and its switch. */
export const SCORED = scoredCaptcha();
