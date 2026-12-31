/**
 * The refusal a CAPTCHA rule answers with, as a browser reads it, and
 * what solving it gives back. Shared by the widgets and the
 * `@bunnery/client` middleware. No runtime import.
 */

import type { JsonValue } from "@bunnery/contract";

/** The header a token is sent in when the refusal names none. */
export const DEFAULT_CAPTCHA_HEADER = "x-captcha-response";

/** The header that names the provider a token was solved with. */
export const CAPTCHA_PROVIDER_HEADER = "x-captcha-provider";

/**
 * One CAPTCHA a refused client may solve, as a refusal lists it in
 * `captcha.providers`; also what {@link renderCaptcha} draws.
 */
export interface CaptchaProblemProvider {
  /** The provider's name on the server (its key in `captchaProviders()`). */
  readonly provider: string;
  /** The form field its token is posted in: `cf-turnstile-response`, `h-captcha-response`, `g-recaptcha-response`, `altcha`. */
  readonly field: string;
  /** The action the token must be made for, when the rule names one. */
  readonly action?: string;
  /**
   * What the widget needs: `{ siteKey }` for a hosted CAPTCHA (reCAPTCHA's
   * also has `version`, its `size` and `host`), the challenge itself for
   * the proof of work; `null` when the server could not issue one.
   */
  readonly data: JsonValue;
}

/** The `application/problem+json` body of a CAPTCHA refusal. */
export interface CaptchaProblem {
  /** Always `about:blank`. */
  readonly type: "about:blank";
  /** `Forbidden`, or `Service Unavailable`. */
  readonly title: string;
  /** `403`, or `503` for `captcha_unavailable`. */
  readonly status: number;
  /**
   * What happened: no token (`captcha_required`), a refused one
   * (`captcha_failed`, with a fresh challenge), or a provider that could
   * not answer (`captcha_unavailable`).
   */
  readonly code: "captcha_required" | "captcha_failed" | "captcha_unavailable";
  /** What to solve, and where to send the token. */
  readonly captcha: {
    /** The CAPTCHAs, in order: solve the first the page can. */
    readonly providers: readonly CaptchaProblemProvider[];
    /** The header to send the token in; absent when the server reads none (post the token in its field then). */
    readonly header?: string;
  };
}

/** A solved CAPTCHA: the token and how to send it. */
export interface CaptchaSolution {
  /** The header to send it in: the refusal's, else `x-captcha-response`. */
  readonly header: string;
  /** The provider's token, or the proof of work's answer. */
  readonly token: string;
  /** The provider it was solved with (its name on the server), sent in `x-captcha-provider`; omit to let the server pick. */
  readonly provider?: string;
}

/** Whether `entry` is one of a refusal's CAPTCHAs. */
function isEntry(
  entry: unknown,
): entry is { readonly provider: string; readonly field: string } {
  return (
    typeof entry === "object" &&
    entry !== null &&
    "provider" in entry &&
    typeof entry.provider === "string" &&
    "field" in entry &&
    typeof entry.field === "string"
  );
}

/**
 * Whether `body` is a CAPTCHA refusal (`captcha_required`,
 * `captcha_failed` or `captcha_unavailable`), as a CAPTCHA rule answers.
 */
export function isCaptchaProblem(body: unknown): body is CaptchaProblem {
  if (typeof body !== "object" || body === null) return false;
  const code = "code" in body ? body.code : undefined;
  const captcha = "captcha" in body ? body.captcha : undefined;
  return (
    (code === "captcha_required" ||
      code === "captcha_failed" ||
      code === "captcha_unavailable") &&
    "status" in body &&
    typeof body.status === "number" &&
    typeof captcha === "object" &&
    captcha !== null &&
    "providers" in captcha &&
    Array.isArray(captcha.providers) &&
    captcha.providers.every(isEntry) &&
    (!("header" in captcha) ||
      captcha.header === undefined ||
      typeof captcha.header === "string")
  );
}
