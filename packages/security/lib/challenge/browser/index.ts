/**
 * `@bunnery/security/challenge/browser`: answering a challenge from a
 * browser, or any runtime with Web Crypto and `fetch`. Browser-safe: no
 * runtime import at all, so a page bundles only what it calls.
 *
 * - {@link solvePow}: solves a proof-of-work challenge (`powChallenge`'s
 *   data) with `crypto.subtle`, answering what its verify accepts;
 * - {@link isChallengeProblem}: whether a `403` body is the challenge
 *   problem the `challenges` flow answers an API request with;
 * - {@link answerChallenge}: solves that problem's challenge, posts the
 *   answer to its path, and returns the clearance (the server also sets it
 *   as a cookie).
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
/**
 * The challenge a proof of work issues (ALTCHA's v1 challenge), as the
 * challenge problem carries it in `challenge.data`.
 */
export interface PowChallengeData {
  /** Always `SHA-256`. */
  readonly algorithm: "SHA-256";
  /** `hex(SHA-256(salt + number))`. */
  readonly challenge: string;
  /** The largest number to try. */
  readonly maxnumber: number;
  /** Random hex, then `?expires=…&c=…&`. */
  readonly salt: string;
  /** `hex(HMAC-SHA-256(key, challenge))`. */
  readonly signature: string;
}

/** Options for {@link solvePow}. */
export interface SolvePowOptions {
  /** Stops the search: the promise rejects with the signal's reason. */
  readonly signal?: AbortSignal;
  /**
   * The most numbers to try, whatever the challenge says: a guard against
   * a challenge that would keep the page busy. Default `10_000_000`.
   */
  readonly maxNumber?: number;
}

/** The challenge problem's `challenge` member: what the client must answer. */
export interface ChallengeProblemChallenge {
  /** The provider's id: `pow` for the proof of work, which {@link answerChallenge} solves. */
  readonly provider: string;
  /** The form field the answer goes in, for a page that posts a form. */
  readonly field: string;
  /** Where to post the answer: the flow's answer endpoint. */
  readonly path: string;
  /** What the provider needs to be solved: for `pow`, {@link PowChallengeData}; `null` without. */
  readonly data: unknown;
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

/** How many digests are computed at once. */
const BATCH = 256;

/** The most numbers {@link solvePow} tries by default. */
const DEFAULT_MAX_NUMBER = 10_000_000;

/** `bytes` as lowercase hex. */
function hexOf(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Standard base64 of `text`'s UTF-8 bytes, as Node's `Buffer` writes it. */
function base64Of(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text))
    binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Whether `data` has a proof of work's fields. */
function isPowData(data: unknown): data is PowChallengeData {
  if (typeof data !== "object" || data === null) return false;
  const pow = data as Record<string, unknown>;
  return (
    pow.algorithm === "SHA-256" &&
    typeof pow.challenge === "string" &&
    /^[0-9a-f]{64}$/.test(pow.challenge) &&
    typeof pow.salt === "string" &&
    typeof pow.signature === "string" &&
    Number.isSafeInteger(pow.maxnumber) &&
    (pow.maxnumber as number) >= 0
  );
}

/**
 * The answer to `data` once `number` is found: `base64(JSON({ algorithm,
 * challenge, number, salt, signature }))`, ALTCHA's v1 payload. Shared
 * with the synchronous `solvePowChallenge`.
 */
export function powAnswer(data: PowChallengeData, number: number): string {
  return base64Of(
    JSON.stringify({
      algorithm: data.algorithm,
      challenge: data.challenge,
      number,
      salt: data.salt,
      signature: data.signature,
    }),
  );
}

/**
 * Solves a proof-of-work challenge with Web Crypto: finds the number whose
 * `SHA-256(salt + number)` is the challenge and returns the answer to post
 * (what `powChallenge`'s verify accepts); `undefined` when no number up to
 * `maxnumber` matches. Throws a `TypeError` for data that is not a proof of
 * work's, and rejects with the signal's reason when aborted.
 */
export async function solvePow(
  data: PowChallengeData,
  options: SolvePowOptions = {},
): Promise<string | undefined> {
  if (!isPowData(data)) {
    throw new TypeError(
      'solvePow(): not a proof of work\'s challenge: { algorithm: "SHA-256", challenge, maxnumber, salt, signature }',
    );
  }
  const { signal } = options;
  const last = Math.min(
    data.maxnumber,
    options.maxNumber ?? DEFAULT_MAX_NUMBER,
  );
  const encoder = new TextEncoder();
  for (let start = 0; start <= last; start += BATCH) {
    signal?.throwIfAborted();
    const end = Math.min(last, start + BATCH - 1);
    const digests = await Promise.all(
      Array.from(
        { length: end - start + 1 },
        async (_, offset) =>
          await crypto.subtle.digest(
            "SHA-256",
            encoder.encode(data.salt + (start + offset)),
          ),
      ),
    );
    const found = digests.findIndex(
      (digest) => hexOf(new Uint8Array(digest)) === data.challenge,
    );
    if (found !== -1) return powAnswer(data, start + found);
  }
  signal?.throwIfAborted();
  return undefined;
}

/** Whether `body` is the challenge problem (`403`, `challenge_required` or `challenge_failed`). */
export function isChallengeProblem(body: unknown): body is ChallengeProblem {
  if (typeof body !== "object" || body === null) return false;
  const problem = body as Record<string, unknown>;
  const challenge = problem.challenge as Record<string, unknown> | undefined;
  return (
    problem.status === 403 &&
    (problem.code === "challenge_required" ||
      problem.code === "challenge_failed") &&
    typeof challenge === "object" &&
    challenge !== null &&
    typeof challenge.provider === "string" &&
    typeof challenge.field === "string" &&
    typeof challenge.path === "string"
  );
}

/** Whether `body` is a clearance. */
function isClearance(body: unknown): body is ChallengeClearance {
  if (typeof body !== "object" || body === null) return false;
  const clearance = body as Record<string, unknown>;
  return (
    typeof clearance.clearance === "string" &&
    typeof clearance.header === "string" &&
    typeof clearance.expiresAt === "string"
  );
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
  const answer = await solvePow(challenge.data as PowChallengeData, {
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
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new ChallengeAnswerError(
      `the answer was refused (${response.status})`,
      response.status,
      isChallengeProblem(body) ? body : undefined,
    );
  }
  if (!isClearance(body)) {
    throw new ChallengeAnswerError(
      "the answer endpoint did not return a clearance",
      response.status,
    );
  }
  return {
    clearance: body.clearance,
    header: body.header,
    expiresAt: body.expiresAt,
  };
}
