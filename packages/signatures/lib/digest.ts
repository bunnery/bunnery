/** `Content-Digest` (RFC 9530): the digest of a message's content. */
import { toBase64, utf8 } from "./bytes";

/**
 * The algorithms a `Content-Digest` is made and checked with: the two RFC
 * 9530 lists as active. The deprecated ones (`md5`, `sha`, `crc32c`, …) must
 * not be used where a digest is signed, so they are never accepted.
 */
export const DIGEST_ALGORITHMS = ["sha-256", "sha-512"] as const;

/** One of {@link DIGEST_ALGORITHMS}. */
export type DigestAlgorithm = (typeof DIGEST_ALGORITHMS)[number];

/** The content as bytes. */
export function contentBytes(
  body: Uint8Array | ArrayBuffer | string,
): Uint8Array<ArrayBuffer> | Uint8Array {
  if (typeof body === "string") return utf8(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (body instanceof Uint8Array) return body;
  throw new TypeError(
    "the body must be a Uint8Array, an ArrayBuffer or a string",
  );
}

/** Refuses an algorithm that is not one of {@link DIGEST_ALGORITHMS}. */
export function checkDigestAlgorithm(algorithm: unknown): DigestAlgorithm {
  if (algorithm !== "sha-256" && algorithm !== "sha-512")
    throw new TypeError(
      `the digest algorithm must be "sha-256" or "sha-512", not ${JSON.stringify(algorithm)}`,
    );
  return algorithm;
}

/** A `Content-Digest` member: `sha-256=:<base64>:`. */
export function digestMember(
  algorithm: DigestAlgorithm,
  digest: Uint8Array,
): string {
  return `${algorithm}=:${toBase64(digest)}:`;
}

/**
 * The `Content-Digest` field value of `body` (RFC 9530 §2):
 * `sha-256=:<base64 of the SHA-256 of the bytes>:`. The digest is of the
 * bytes as sent: with a content coding such as gzip, of the coded bytes;
 * a string is its UTF-8 bytes.
 *
 * Runs on WebCrypto, in a browser and in Bun. A server checks one with
 * `verifyContentDigest()` from `@bunnery/signatures/server`.
 *
 * ```ts
 * await contentDigest('{"hello": "world"}\n'); // "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:"
 * ```
 *
 * @param body The content, as sent.
 * @param algorithm `"sha-256"` (the default) or `"sha-512"`.
 */
export async function contentDigest(
  body: Uint8Array | ArrayBuffer | string,
  algorithm: "sha-256" | "sha-512" = "sha-256",
): Promise<string> {
  const name = checkDigestAlgorithm(algorithm);
  const bytes = contentBytes(body);
  const digest = await crypto.subtle.digest(
    name === "sha-256" ? "SHA-256" : "SHA-512",
    bytes,
  );
  return digestMember(name, new Uint8Array(digest));
}
