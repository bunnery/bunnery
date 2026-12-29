/** What `encryptedRoute()` answers the requests it does not let through. */
import type { BunResponse, BunResponseTransformBody } from "@bunnery/common";
import type { DecryptionErrorCode } from "../errors";

/** Why a request was refused: the `code` of the answer. */
export type RefusalCode =
  | Exclude<DecryptionErrorCode, "WRONG_PURPOSE">
  | "ENCRYPTION_REQUIRED"
  | "WRONG_ROUTE"
  | "TOO_LARGE"
  | "EXPIRED"
  | "REPLAYED";

/** Each refusal's status, title and text. None says more about why a decryption failed. */
const REFUSALS: Readonly<
  Record<RefusalCode, readonly [status: number, title: string, detail: string]>
> = {
  ENCRYPTION_REQUIRED: [
    415,
    "Unsupported Media Type",
    "This route takes encrypted requests only",
  ],
  MALFORMED: [400, "Bad Request", "The request is not an encrypted message"],
  DECRYPTION_FAILED: [400, "Bad Request", "The request could not be decrypted"],
  POST_QUANTUM_REQUIRED: [
    400,
    "Bad Request",
    "The request was encrypted without the post-quantum protection this server requires",
  ],
  WRONG_ROUTE: [
    400,
    "Bad Request",
    "The request was encrypted for another method, path or query",
  ],
  TOO_LARGE: [
    413,
    "Content Too Large",
    "The request is larger than this route accepts",
  ],
  EXPIRED: [
    400,
    "Bad Request",
    "The request was encrypted too long ago, or by a clock that is wrong",
  ],
  UNKNOWN_KEY: [
    422,
    "Unprocessable Content",
    "The request was encrypted with a key this server does not have",
  ],
  REPLAYED: [409, "Conflict", "The request was already received"],
};

/** The body of the answer to each refusal, which holds nothing of the request. */
const BODIES: ReadonlyMap<string, string> = new Map(
  Object.entries(REFUSALS).map(([code, [status, title, detail]]) => [
    code,
    JSON.stringify({
      type: `urn:bunnery-encryption:error:${code}`,
      title,
      status,
      code,
      detail,
    }),
  ]),
);

const ALL_BODIES: ReadonlySet<string> = new Set(BODIES.values());

/**
 * Whether `body` is that of a refusal. Those are never encrypted, even on a
 * request that was opened further up: every copy of a request has the same
 * reply key, so one answered to a copy would pass for the answer to a request
 * that has run. It is told by its text, which holds nothing to protect.
 */
export const isRefusal = (
  body: BunResponseTransformBody | undefined,
): boolean => typeof body === "string" && ALL_BODIES.has(body);

/** Answers with a refusal, in the form of @bunnery/common's own. */
export function refuse(res: BunResponse, code: RefusalCode): void {
  res.status(REFUSALS[code][0]);
  res.setHeader("Content-Type", "application/problem+json");
  res.setHeader("Cache-Control", "no-store");
  // Every code has its body.
  res.send(BODIES.get(code)!);
}
