/** Signing a request (RFC 9421 §3.1), on WebCrypto. */
import type { SignRequestOptions } from "./types";
import { buildBase } from "./base";
import { toBase64, utf8 } from "./bytes";
import { contentDigest } from "./digest";
import { parseSignatureInput, serializeSignatureInput } from "./input";
import { checkLifetime, readNow, randomId } from "./jose";
import { isKey } from "./structured";

/** The components every signature covers. */
const ALWAYS = ["@method", "@target-uri"] as const;

/** The components a request with a body adds. */
const WITH_BODY = ["content-digest", "content-type"] as const;

/** The hash an HMAC key's algorithm (an `HmacKeyAlgorithm`) names, or `undefined`. */
function hmacHashOf(algorithm: CryptoKey["algorithm"]): string | undefined {
  if (!("hash" in algorithm)) return undefined;
  const hash = algorithm.hash;
  return typeof hash === "object" &&
    hash !== null &&
    "name" in hash &&
    typeof hash.name === "string"
    ? hash.name
    : undefined;
}

/** The WebCrypto key for `options`, checked against its algorithm. */
async function signingKey(
  alg: SignRequestOptions["alg"],
  key: CryptoKey | Uint8Array,
): Promise<CryptoKey> {
  if (alg === "hmac-sha256") {
    if (key instanceof Uint8Array) {
      if (key.length < 32)
        throw new RangeError(
          `an hmac-sha256 secret must have at least 32 bytes, not ${key.length}`,
        );
      return crypto.subtle.importKey(
        "raw",
        new Uint8Array(key),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
    }
    if (
      key.algorithm.name !== "HMAC" ||
      hmacHashOf(key.algorithm) !== "SHA-256"
    )
      throw new TypeError(
        "an hmac-sha256 key must be the secret's bytes or an HMAC SHA-256 CryptoKey",
      );
    return key;
  }
  if (alg === "ed25519") {
    if (key instanceof Uint8Array || key.algorithm.name !== "Ed25519")
      throw new TypeError("an ed25519 key must be a private Ed25519 CryptoKey");
    return key;
  }
  throw new TypeError(
    `alg must be "ed25519" or "hmac-sha256", not ${JSON.stringify(alg)}`,
  );
}

/**
 * Signs a request (RFC 9421) and answers a copy with its `Signature-Input`
 * and `Signature` fields, and a `Content-Digest` when it has a body and
 * none yet.
 *
 * The signature covers `@method`, `@target-uri` (the request's URL, as
 * sent: sign the public URL, and don't re-order its query afterwards) and,
 * with a body, `content-digest` and `content-type`, plus `components`. Its
 * parameters are `created`, `expires` (`lifetime` seconds later), `nonce`,
 * `keyid` and, with one, `tag`.
 *
 * ```ts
 * const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "Ed25519" }, false, ["sign"]);
 * const signed = await signRequest(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body }), {
 *   alg: "ed25519",
 *   key,
 *   keyId: "k1",
 * });
 * await fetch(signed);
 * ```
 *
 * Throws a `TypeError` for a key that does not suit `alg`, a body without a
 * `Content-Type`, a label already used by a signature on the request, or a
 * component the request does not have; a `RangeError` for an HMAC secret
 * under 32 bytes or a `lifetime` outside 1 to 300.
 */
export async function signRequest(
  request: Request,
  options: SignRequestOptions,
): Promise<Request> {
  const { alg, keyId, tag, label = "sig1" } = options;
  const key = await signingKey(alg, options.key);
  if (typeof keyId !== "string" || keyId === "")
    throw new TypeError("keyId must be the key's id, as the server knows it");
  if (!isKey(label))
    throw new TypeError(
      `label must be lower-case letters, digits, "_", "-", "." or "*", starting with a letter, not ${JSON.stringify(label)}`,
    );
  const lifetime = checkLifetime(options.lifetime ?? 60, "lifetime");
  const created = Math.floor(readNow(options.now) / 1000);

  const headers = new Headers(request.headers);
  const body =
    request.body === null
      ? new Uint8Array(0)
      : new Uint8Array(await request.clone().arrayBuffer());
  const components: string[] = [...ALWAYS];
  if (body.length > 0) {
    if (!headers.has("content-type"))
      throw new TypeError(
        "a request with a body needs a Content-Type: the signature covers it",
      );
    if (!headers.has("content-digest"))
      headers.set("content-digest", await contentDigest(body));
    components.push(...WITH_BODY);
  }
  for (const name of options.components ?? [])
    if (!components.includes(name)) components.push(name);

  const existing = headers.get("signature-input");
  if (existing !== null && parseSignatureInput(existing)?.has(label) !== false)
    throw new TypeError(
      `the request already has a signature labelled ${JSON.stringify(label)}, or a Signature-Input that does not parse: give this one another label`,
    );

  const value = serializeSignatureInput({
    components,
    params: {
      created,
      expires: created + lifetime,
      nonce: options.nonce ?? randomId(),
      keyid: keyId,
      tag,
    },
  });
  const base = buildBase(
    { method: request.method, url: request.url, headers },
    components,
    value,
  );
  if (typeof base !== "string") throw new TypeError(base.problem);
  const signature = await crypto.subtle.sign(
    key.algorithm.name === "HMAC" ? "HMAC" : { name: "Ed25519" },
    key,
    utf8(base),
  );
  headers.append("signature-input", `${label}=${value}`);
  headers.append(
    "signature",
    `${label}=:${toBase64(new Uint8Array(signature))}:`,
  );
  return new Request(request, {
    headers,
    body: request.body === null ? null : body,
  });
}
