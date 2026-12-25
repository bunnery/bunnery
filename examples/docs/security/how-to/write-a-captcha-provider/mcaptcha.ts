import type {
  CaptchaAssessment,
  CaptchaFailure,
  CaptchaProvider,
} from "@bunnery/security/challenge";

interface McaptchaOptions {
  // Your mCaptcha instance, such as https://mcaptcha.example.com.
  instance: string;
  siteKey: string;
  secret: string;
}

// The form field mCaptcha's widget posts its token in.
const FIELD = "mcaptcha__token";

export function mcaptcha(options: McaptchaOptions): CaptchaProvider {
  const verifyUrl = `${options.instance}/api/v1/pow/siteverify`;
  const widget = `${options.instance}/widget/?sitekey=${options.siteKey}`;

  // One shape for every outcome: undefined where the answer has nothing.
  const outcome = (
    reason: CaptchaFailure | undefined,
    detail?: string,
  ): CaptchaAssessment => ({
    ok: reason === undefined,
    provider: "mcaptcha",
    score: undefined,
    action: undefined,
    hostname: undefined,
    codes: [],
    reason,
    detail,
    unavailable: reason === "unavailable",
    testKey: false,
  });

  async function assess(token: string): Promise<CaptchaAssessment> {
    if (token.length === 0) return outcome("missing", "no token");
    if (token.length > 2048) return outcome("oversized", "token too long");
    let response: Response;
    try {
      response = await fetch(verifyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          key: options.siteKey,
          secret: options.secret,
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return outcome("unavailable", "mCaptcha did not answer");
    }
    if (!response.ok) {
      return outcome("unavailable", `mCaptcha answered ${response.status}`);
    }
    const answer = (await response.json()) as { valid?: unknown };
    return answer.valid === true
      ? outcome(undefined)
      : outcome("rejected", "mCaptcha refused the token");
  }

  return {
    id: "mcaptcha",
    field: FIELD,
    answers: {
      score: false,
      action: false,
      cdata: false,
      maxTokenLength: 2048,
      tokenLifetimeMs: 5 * 60_000,
    },
    issue: () => ({
      provider: "mcaptcha",
      field: FIELD,
      html: `<iframe src="${widget}" title="CAPTCHA"></iframe>`,
      origins: { frame: [options.instance] },
      data: { siteKey: options.siteKey, field: FIELD },
    }),
    assess,
    async verify(answer) {
      const result = await assess(answer);
      return { ok: result.ok, reason: result.detail };
    },
  };
}
