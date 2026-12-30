/**
 * Challenges: a provider-neutral interface. A provider
 * issues what the client must solve and verifies the answer on the server;
 * it never trusts the client alone.
 */

import type { JsonValue } from "@bunnery/contract";

/** What a provider knows of the request it challenges or verifies. */
export interface ChallengeContext {
  /** The client's address, as the engine resolved it (`""` when there is none). */
  readonly client: string;
  /** The request's risk (its decision's `risk`): a provider may make the challenge harder with it. */
  readonly risk: number;
  /** The host the request was made to, without the port, for the hosted CAPTCHAs' hostname check. */
  readonly hostname: string;
  /** The request's `User-Agent` (`""` when it sent none), which reCAPTCHA Enterprise's assessment takes. Absent where the caller does not know it. */
  readonly userAgent?: string;
}

/**
 * What the client must solve, as the challenge page and API clients see it.
 * A provider builds it; the page puts it under its strict CSP.
 */
export interface ChallengeDescriptor {
  /** The provider's id (`pow`, `turnstile`, `hcaptcha`, or one's own). */
  readonly provider: string;
  /** The form field the answer is posted in (`altcha`, `cf-turnstile-response`, `h-captcha-response`). */
  readonly field: string;
  /**
   * The widget's markup, placed in the page's form. No script to run here
   * (scripts go in {@link scripts} or {@link script}); a JSON data block
   * (`<script type="application/json">`) is fine, as it never runs.
   */
  readonly html: string;
  /** Script URLs the page loads (a hosted CAPTCHA's), allowed by its CSP. */
  readonly scripts?: readonly string[];
  /** An inline script the page runs (with its nonce): the proof of work's solver. */
  readonly script?: string;
  /** Origins the page's CSP allows beside `'self'`, by directive. */
  readonly origins?: {
    /**
     * `script-src`, beside the origins of {@link ChallengeDescriptor.scripts}:
     * where a widget's script loads more script from (hCaptcha's
     * `https://*.hcaptcha.com`). Each must be an `http:` or `https:` host
     * source, such as `https://*.example.com`; anything else (a keyword such
     * as `'unsafe-inline'`, a value with a space or `;`) is left out of the
     * policy.
     */
    readonly script?: readonly string[];
    /** `frame-src` (a CAPTCHA's iframe). */
    readonly frame?: readonly string[];
    /** `connect-src`. */
    readonly connect?: readonly string[];
    /** `style-src`. */
    readonly style?: readonly string[];
  };
  /** What an API client needs to solve it without the page (the proof of work's challenge). */
  readonly data?: JsonValue;
}

/** A provider's verdict on an answer. */
export interface ChallengeVerdict {
  /** Whether the answer is good. */
  readonly ok: boolean;
  /** Why not, for logs (never sent to the client). */
  readonly reason?: string;
}

/**
 * A challenge provider: issues what the client must
 * solve, and verifies the answer it posts back.
 */
export interface ChallengeProvider {
  /** Its id, for logs and the descriptor. */
  readonly id: string;
  /** The form field its answer is posted in. */
  readonly field: string;
  /** Builds what the client must solve. */
  issue: (
    context: ChallengeContext,
  ) => ChallengeDescriptor | Promise<ChallengeDescriptor>;
  /** Verifies the client's answer, from the descriptor's form field. */
  verify: (
    answer: string,
    context: ChallengeContext,
  ) => ChallengeVerdict | Promise<ChallengeVerdict>;
}

/**
 * Why a CAPTCHA token failed, in the library's words, for logs, events and
 * analytics (never sent to the client):
 *
 * - `missing`: no token, or an empty one;
 * - `oversized`: longer than the provider takes (refused unsent);
 * - `rejected`: the provider said no (an invalid, expired or reused token);
 * - `host`: solved on a host not in `hostnames`;
 * - `action`: rendered for another action, or the answer names none;
 * - `cdata`: Turnstile's customer data did not match;
 * - `score`: below `minScore`, or no score in the answer;
 * - `replayed`: seen before by this process or the shared store;
 * - `test-key`: answered by the provider's published test key, outside test mode;
 * - `unavailable`: the provider did not answer (a timeout, a network error, a 5xx);
 * - `misconfigured`: the provider refused our request (a wrong secret or site key, a 4xx).
 */
export type CaptchaFailure =
  | "missing"
  | "oversized"
  | "rejected"
  | "host"
  | "action"
  | "cdata"
  | "score"
  | "replayed"
  | "test-key"
  | "unavailable"
  | "misconfigured";

/**
 * What one check expects of a token, beside the provider's own options
 * (each field here wins over the provider's).
 */
export interface CaptchaExpectation {
  /** The action the widget was rendered with; a token for another, or one naming none, fails. Default: the provider's `action`, else not checked. */
  readonly action?: string;
  /**
   * The lowest score that passes, from `0` (a bot) to `1` (a person): only
   * for a provider whose answer carries one ({@link CaptchaAnswers.score}).
   * An answer without a score fails. Default: not checked.
   */
  readonly minScore?: number;
  /** Turnstile's customer data (`data-cdata`) the token must carry. Default: not checked. */
  readonly cdata?: string;
  /** The hostnames a token may be solved on. Default: the provider's `hostnames`, else the request's host. */
  readonly hostnames?: readonly string[];
  /** Accepts the provider's published test keys (and their fixed host). Default: the provider's `testMode`, else `false`. */
  readonly testMode?: boolean;
}

/**
 * What a provider learned from one token. Every field is always present
 * (`undefined` where the answer had nothing), so every outcome has one shape.
 */
export interface CaptchaAssessment {
  /** Whether the token passed every check: success, host, action, customer data, score and single use. */
  readonly ok: boolean;
  /** The provider's id (`turnstile`, `hcaptcha`, `pow`, …). */
  readonly provider: string;
  /** The answer's score, normalised from `0` (a bot) to `1` (a person); hCaptcha's risk score is inverted. `undefined` when it had none. */
  readonly score: number | undefined;
  /** The action the answer names, when it names one. */
  readonly action: string | undefined;
  /** The hostname the answer names, when it names one. */
  readonly hostname: string | undefined;
  /** The provider's own error codes, for logs. */
  readonly codes: readonly string[];
  /** Why it failed; `undefined` when it passed. */
  readonly reason: CaptchaFailure | undefined;
  /** The failure in a sentence, for logs; `undefined` when it passed. */
  readonly detail: string | undefined;
  /** Whether the provider could not give a verdict (`unavailable` or `misconfigured`), so the token itself was not judged. */
  readonly unavailable: boolean;
  /** Whether the answer came from the provider's published test key. */
  readonly testKey: boolean;
}

/** What a provider's answers can carry, for checking a rule's expectations once, at setup. */
export interface CaptchaAnswers {
  /** Whether an answer can carry a score (reCAPTCHA v3, hCaptcha Enterprise). */
  readonly score: boolean;
  /** Whether an answer names the widget's action (Turnstile, reCAPTCHA). */
  readonly action: boolean;
  /** Whether an answer carries customer data (Turnstile's `cdata`). */
  readonly cdata: boolean;
  /** The longest token the provider takes, in characters. */
  readonly maxTokenLength: number;
  /** How long a token stays valid, in ms: how long the replay cache remembers it. */
  readonly tokenLifetimeMs: number;
}

/**
 * A CAPTCHA provider: a {@link ChallengeProvider} that also judges a token
 * against a check's expectations, for a token that arrives on the request
 * it protects as well as at the challenge endpoint.
 */
export interface CaptchaProvider extends ChallengeProvider {
  /** What its answers can carry. */
  readonly answers: CaptchaAnswers;
  /** Judges `token` against `expect`; never throws, and fails closed. */
  assess: (
    token: string,
    expect: CaptchaExpectation,
    context: ChallengeContext,
  ) => Promise<CaptchaAssessment>;
}
