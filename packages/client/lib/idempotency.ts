/**
 * Idempotency keys for @bunnery/client's calls, loaded only by a call that
 * sends one: which key and header a call uses, and whether an answer is the
 * `409` of a key still running.
 */
import type { ClientError } from "./errors";

/** The header a key goes in when the manifest names none. */
const IDEMPOTENCY_HEADER = "Idempotency-Key";

/** A key the client sends: 1 to 255 visible ASCII characters (space included), no `"` or `\`. */
const KEY_PATTERN = /^[\x20\x21\x23-\x5B\x5D-\x7E]{1,255}$/;

/** The problem code of a `409` that a keyed call retries. */
const IN_FLIGHT = "idempotency-key-in-flight";

/** Whether a `409`'s body is the problem of a key still running. */
function isInFlight(problem: unknown): problem is { code: typeof IN_FLIGHT } {
  return (
    typeof problem === "object" &&
    problem !== null &&
    "code" in problem &&
    problem.code === IN_FLIGHT
  );
}

/** A call's idempotency key and the header it goes in. */
export interface CallKey {
  /** The request header. */
  readonly header: string;
  /** The key, the same on every attempt of the call. */
  readonly key: string;
}

/**
 * A random UUID (version 4), from `crypto.getRandomValues()`: a browser has
 * `crypto.randomUUID()` only on a secure page.
 */
function randomUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  let hex = "";
  for (const byte of bytes) hex += (byte | 256).toString(16).slice(1);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The key and header of one call: its own `idempotencyKey` (checked), else
 * a new random key in the route's header, or in `Idempotency-Key`.
 *
 * @param key    The route key, for the error.
 * @param given  The call's `idempotencyKey`, when it has one.
 * @param header The route's idempotency header from the manifest, when it
 *   names one.
 * @param Failure The client's `ClientError`, passed in so that this chunk
 *   shares no module with the entry.
 * @throws {ClientError} for a key the server would refuse.
 */
export function keyFor(
  key: string,
  given: string | undefined,
  header: string | undefined,
  Failure: typeof ClientError,
): CallKey {
  if (
    given !== undefined &&
    (typeof given !== "string" || !KEY_PATTERN.test(given))
  )
    throw new Failure(
      `${key}: idempotencyKey must be 1 to 255 visible ASCII characters, without " or \\`,
      { key },
    );
  return { header: header ?? IDEMPOTENCY_HEADER, key: given ?? randomUuid() };
}

/**
 * Whether a keyed call retries `response`: a `409` of the key still running
 * (`idempotency-key-in-flight`, read from a copy so the body stays unread)
 * always; a `400` or `422`, a refusal of the key itself, never; any other
 * status when `on` lists it.
 */
export async function retries(
  response: Response,
  on: readonly (number | "network")[],
): Promise<boolean> {
  const { status } = response;
  if (status === 409)
    return response
      .clone()
      .json()
      .then(isInFlight, () => false);
  return status !== 400 && status !== 422 && on.includes(status);
}
