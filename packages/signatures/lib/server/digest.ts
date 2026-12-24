/** Checking a `Content-Digest` (RFC 9530) on `node:crypto`, synchronously. */
import { createHash, timingSafeEqual } from "node:crypto";
import { isInnerList, parseDictionary } from "../structured";

/** The longest `Content-Digest` read: both accepted digests fit in a fraction of it. */
const MAX_FIELD_LENGTH = 4096;

/** The digest lengths of the accepted algorithms, in bytes. */
const LENGTHS: Readonly<Record<string, number>> = {
  "sha-256": 32,
  "sha-512": 64,
};

/**
 * Whether a `Content-Digest` field matches `body` (RFC 9530). Only
 * `sha-256` and `sha-512` count, the algorithms RFC 9530 lists as active:
 * at least one of them must be there, and each one there must match the
 * bytes. Others (`md5`, `sha`, …) are ignored, so a field with only those is
 * `false`, as are a field that does not parse and a missing one (`null`).
 *
 * ```ts
 * verifyContentDigest(req.headers.get("content-digest"), bodyBytes);
 * ```
 *
 * @param field The field's value, or `null` when the request has none.
 * @param body The content as received: with a content coding, the coded bytes.
 */
export function verifyContentDigest(
  field: string | null | undefined,
  body: Uint8Array,
): boolean {
  if (typeof field !== "string" || field.length > MAX_FIELD_LENGTH)
    return false;
  const members = parseDictionary(field, 8);
  if (members === undefined) return false;
  let checked = 0;
  for (const [algorithm, member] of members) {
    const length = LENGTHS[algorithm];
    if (length === undefined) continue;
    if (isInnerList(member) || !(member.value instanceof Uint8Array))
      return false;
    const sent = member.value;
    if (sent.length !== length) return false;
    const actual = createHash(algorithm === "sha-256" ? "sha256" : "sha512")
      .update(body)
      .digest();
    if (!timingSafeEqual(actual, sent)) return false;
    checked++;
  }
  return checked > 0;
}
