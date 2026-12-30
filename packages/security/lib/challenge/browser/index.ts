/**
 * `@bunnery/security/challenge/browser`: answering a challenge or a CAPTCHA
 * from a browser. Browser-safe and tree-shakable: no `node:*`, no server
 * code, nothing run at import (no global, script tag or widget until a
 * function is called), so a page bundles only what it calls.
 *
 * Challenges:
 *
 * - {@link solvePow}: solves a proof-of-work challenge (`powChallenge`'s
 *   data) with `crypto.subtle`, answering what its verify accepts;
 * - {@link isChallengeProblem}: whether a `403` body is the challenge
 *   problem the `challenges` flow answers an API request with;
 * - {@link answerChallenge}: solves that problem's challenge, posts the
 *   answer to its path, and returns the clearance (the server also sets it
 *   as a cookie).
 *
 * CAPTCHAs (a CAPTCHA rule's refusal, or a widget on a form):
 *
 * - {@link renderCaptcha}, {@link attachCaptcha} and
 *   {@link solveCaptchaProblem} draw any built-in provider (Turnstile,
 *   hCaptcha, reCAPTCHA v2 and v3, the proof of work), so they bundle
 *   them all; each provider's loader (`turnstileLoader`, …) draws its own
 *   alone;
 * - {@link loadCaptchaScript} inserts a provider's script with the page's
 *   CSP nonce, {@link executeRecaptcha} gets a reCAPTCHA v3 token at an
 *   action, {@link isCaptchaProblem} recognises the refusal.
 *
 * @example
 * ```ts
 * import { answerChallenge, isChallengeProblem } from "@bunnery/security/challenge/browser";
 *
 * let response = await fetch("/api/login", init);
 * const body = await response.clone().json().catch(() => undefined);
 * if (response.status === 403 && isChallengeProblem(body)) {
 *   const { header, clearance } = await answerChallenge(body);
 *   response = await fetch("/api/login", { ...init, headers: { ...init.headers, [header]: clearance } });
 * }
 * ```
 */
import type { JsonValue } from "@bunnery/contract";
import { solveData } from "./pow";

export { powAnswer, solvePow } from "./pow";
export type { PowChallengeData, SolvePowOptions } from "./pow";

export { isCaptchaProblem } from "./captchaProblem";
export type {
  CaptchaProblem,
  CaptchaProblemProvider,
  CaptchaSolution,
} from "./captchaProblem";
export { loadCaptchaScript } from "./loader";
export type {
  CaptchaLoader,
  CaptchaWidget,
  LoadCaptchaScriptOptions,
  RenderCaptchaOptions,
} from "./loader";
export { attachCaptcha, renderCaptcha, solveCaptchaProblem } from "./captcha";
export type {
  AttachCaptchaOptions,
  SolveCaptchaProblemOptions,
} from "./captcha";
export { turnstileLoader } from "./turnstile";
export { hcaptchaLoader } from "./hcaptcha";
export { executeRecaptcha, recaptchaLoader } from "./recaptcha";
export type { ExecuteRecaptchaOptions } from "./recaptcha";
export { powLoader } from "./powWidget";

/** The challenge problem's `challenge` member: what the client must answer. */
export interface ChallengeProblemChallenge {
  /** The provider's id: `pow` for the proof of work, which {@link answerChallenge} solves. */
  readonly provider: string;
  /** The form field the answer goes in, for a page that posts a form. */
  readonly field: string;
  /** Where to post the answer: the flow's answer endpoint. */
  readonly path: string;
  /** What the provider needs to be solved: for `pow`, {@link PowChallengeData}; `null` without. */
  readonly data: JsonValue;
}

/**
 * The `403` problem the `challenges` flow answers an API request with
 * (`application/problem+json`): `challenge_required`, or
 * `challenge_failed` after a wrong answer.
 */
export interface ChallengeProblem {
  /** `about:blank`. */
  readonly type: string;
  /** `Forbidden`. */
  readonly title: string;
  /** `403`. */
  readonly status: 403;
  /** Why: a challenge is required, or the last answer failed. */
  readonly code: "challenge_required" | "challenge_failed";
  /** What to answer, and where. */
  readonly challenge: ChallengeProblemChallenge;
}

/** What the flow's answer endpoint returns for a right answer. */
export interface ChallengeClearance {
  /** The clearance token: send it in {@link header} where cookies do not go. */
  readonly clearance: string;
  /** The header that carries it (`x-security-clearance` by default). */
  readonly header: string;
  /** When it expires, an ISO date. */
  readonly expiresAt: string;
}

/** Options for {@link answerChallenge}. */
export interface AnswerChallengeOptions {
  /** The `fetch` to post with. Default the global `fetch`. */
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /** Where the challenge's `path` is resolved from (another origin's API). Default: as given, relative to the page. */
  readonly baseUrl?: string | URL;
  /** Whether the post sends and stores cookies, as `fetch`'s `credentials`. Default `same-origin`. */
  readonly credentials?: "omit" | "same-origin" | "include";
  /** Stops the solving and the post. */
  readonly signal?: AbortSignal;
  /** As {@link SolvePowOptions.maxNumber}. */
  readonly maxNumber?: number;
}

/** Why {@link answerChallenge} could not get a clearance. */
export class ChallengeAnswerError extends Error {
  /**
   * @param message What went wrong, for a person.
   * @param status The answer endpoint's HTTP status; `undefined` when nothing was posted.
   * @param problem The new challenge problem a wrong answer is answered with; `undefined` otherwise.
   */
  constructor(
    message: string,
    readonly status?: number,
    readonly problem?: ChallengeProblem,
  ) {
    super(message);
    this.name = "ChallengeAnswerError";
  }
}

/** Whether `body` is the challenge problem (`403`, `challenge_required` or `challenge_failed`). */
export function isChallengeProblem(body: unknown): body is ChallengeProblem {
  if (typeof body !== "object" || body === null) return false;
  const code = "code" in body ? body.code : undefined;
  const challenge = "challenge" in body ? body.challenge : undefined;
  return (
    "status" in body &&
    body.status === 403 &&
    (code === "challenge_required" || code === "challenge_failed") &&
    typeof challenge === "object" &&
    challenge !== null &&
    "provider" in challenge &&
    typeof challenge.provider === "string" &&
    "field" in challenge &&
    typeof challenge.field === "string" &&
    "path" in challenge &&
    typeof challenge.path === "string"
  );
}

/** Whether `body` is a clearance. */
function isClearance(body: unknown): body is ChallengeClearance {
  return (
    typeof body === "object" &&
    body !== null &&
    "clearance" in body &&
    typeof body.clearance === "string" &&
    "header" in body &&
    typeof body.header === "string" &&
    "expiresAt" in body &&
    typeof body.expiresAt === "string"
  );
}

/** What the answer endpoint answered: a clearance, or a new challenge problem. */
interface AnswerBody {
  /** The clearance, for a right answer. */
  readonly clearance: ChallengeClearance | undefined;
  /** The new challenge problem, for a wrong one. */
  readonly problem: ChallengeProblem | undefined;
}

/** The answer endpoint's body, read: what it holds of a clearance or a problem. */
function readAnswerBody(body: unknown): AnswerBody {
  return {
    clearance: isClearance(body) ? body : undefined,
    problem: isChallengeProblem(body) ? body : undefined,
  };
}

/**
 * Answers a challenge problem: solves its proof of work, posts `{ answer }`
 * to its `path` as JSON, and returns the clearance. The server also sets
 * the clearance cookie, so a same-origin page may simply retry; a client
 * that sends no cookies puts `clearance` in the `header` it names.
 *
 * Throws a {@link ChallengeAnswerError} for a challenge that needs its
 * widget (a hosted CAPTCHA), for one no number solves, and when the
 * server refuses the answer (its `status`, and the new `problem` to answer
 * after a wrong one).
 */
export async function answerChallenge(
  problem: ChallengeProblem,
  options: AnswerChallengeOptions = {},
): Promise<ChallengeClearance> {
  const { challenge } = problem;
  if (challenge.provider !== "pow") {
    throw new ChallengeAnswerError(
      `the "${challenge.provider}" challenge is answered with its own widget, not here`,
    );
  }
  const answer = await solveData(challenge.data, {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.maxNumber === undefined
      ? {}
      : { maxNumber: options.maxNumber }),
  });
  if (answer === undefined) {
    throw new ChallengeAnswerError("no number solves this challenge");
  }
  const url =
    options.baseUrl === undefined
      ? challenge.path
      : new URL(challenge.path, options.baseUrl).toString();
  const send = options.fetch ?? globalThis.fetch;
  const response = await send(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ answer }),
    credentials: options.credentials ?? "same-origin",
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const body = readAnswerBody(await response.json().catch(() => undefined));
  if (!response.ok) {
    throw new ChallengeAnswerError(
      `the answer was refused (${response.status})`,
      response.status,
      body.problem,
    );
  }
  if (body.clearance === undefined) {
    throw new ChallengeAnswerError(
      "the answer endpoint did not return a clearance",
      response.status,
    );
  }
  return {
    clearance: body.clearance.clearance,
    header: body.clearance.header,
    expiresAt: body.clearance.expiresAt,
  };
}
