/**
 * The proof of work, solved in the browser with Web Crypto: the search
 * shared by {@link solvePow} (on the calling thread) and the proof of
 * work's widget (in a `Worker`), and the answer it posts. No runtime
 * import.
 */

/**
 * The challenge a proof of work issues (ALTCHA's v1 challenge), as the
 * challenge problem carries it in `challenge.data`.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type literal on purpose: it travels as a challenge problem's JSON data, and an interface has no index signature to match a JSON object
export type PowChallengeData = {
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
};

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

/** How many digests are computed at once. */
export const POW_BATCH = 256;

/** The most numbers {@link solvePow} tries by default. */
export const DEFAULT_POW_MAX_NUMBER = 10_000_000;

/**
 * Searches `start` to `end` (both included) for the number whose
 * `hex(SHA-256(salt + number))` is `challenge`; `-1` when none is.
 *
 * Self-contained on purpose: it uses only its arguments and the platform's
 * globals, so the widget runs its source (`powBatch.toString()`) in a
 * `Worker` unchanged.
 */
export async function powBatch(
  salt: string,
  challenge: string,
  start: number,
  end: number,
): Promise<number> {
  const encoder = new TextEncoder();
  const pending: Promise<ArrayBuffer>[] = [];
  for (let number = start; number <= end; number++) {
    pending.push(
      crypto.subtle.digest("SHA-256", encoder.encode(salt + number)),
    );
  }
  const digests = await Promise.all(pending);
  for (let index = 0; index < digests.length; index++) {
    const bytes = new Uint8Array(digests[index]);
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    if (hex === challenge) return start + index;
  }
  return -1;
}

/** Standard base64 of `text`'s UTF-8 bytes, as Node's `Buffer` writes it. */
function base64Of(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text))
    binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Whether `data` has a proof of work's fields. */
export function isPowData(data: unknown): data is PowChallengeData {
  return (
    typeof data === "object" &&
    data !== null &&
    "algorithm" in data &&
    data.algorithm === "SHA-256" &&
    "challenge" in data &&
    typeof data.challenge === "string" &&
    /^[0-9a-f]{64}$/.test(data.challenge) &&
    "salt" in data &&
    typeof data.salt === "string" &&
    "signature" in data &&
    typeof data.signature === "string" &&
    "maxnumber" in data &&
    typeof data.maxnumber === "number" &&
    Number.isSafeInteger(data.maxnumber) &&
    data.maxnumber >= 0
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

/** The message {@link solvePow} throws for data that is not a proof of work's. */
export const NOT_POW_DATA =
  'not a proof of work\'s challenge: { algorithm: "SHA-256", challenge, maxnumber, salt, signature }';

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
  return await solveData(data, options);
}

/**
 * {@link solvePow} for a value read from a challenge problem: a
 * `TypeError` when it is not a proof of work's challenge.
 *
 * @internal
 */
export async function solveData<TData>(
  data: TData,
  options: SolvePowOptions = {},
): Promise<string | undefined> {
  if (!isPowData(data)) {
    throw new TypeError(`solvePow(): ${NOT_POW_DATA}`);
  }
  const { signal } = options;
  const last = Math.min(
    data.maxnumber,
    options.maxNumber ?? DEFAULT_POW_MAX_NUMBER,
  );
  for (let start = 0; start <= last; start += POW_BATCH) {
    signal?.throwIfAborted();
    const found = await powBatch(
      data.salt,
      data.challenge,
      start,
      Math.min(last, start + POW_BATCH - 1),
    );
    if (found !== -1) return powAnswer(data, found);
  }
  signal?.throwIfAborted();
  return undefined;
}
