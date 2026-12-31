/** Verifying a request signature (RFC 9421 §3.2) on `node:crypto`, synchronously. */
import type { KeyObject } from "node:crypto";
import type { SignedMessage } from "../types";
import type {
  SignatureProblem,
  SignatureVerification,
  VerifyRequestSignatureOptions,
} from "./types";
import { createHmac, timingSafeEqual, verify } from "node:crypto";
import { buildBase } from "../base";
import { utf8 } from "../bytes";
import {
  MAX_FIELD_LENGTH,
  MAX_SIGNATURES,
  parseSignatureInputs,
} from "../input";
import { isInnerList, parseDictionary } from "../structured";
import { verifyContentDigest } from "./digest";
import { MAX_ID_LENGTH, readNow, readSeconds } from "./jose";

/** The least time a nonce is kept: ten minutes. */
const MIN_NONCE_TTL_MS = 600_000;

/** An answer that refuses. */
function refuse(
  code: SignatureProblem,
  detail: string,
  base?: string,
): SignatureVerification {
  return {
    ok: false,
    code,
    detail,
    base,
    keyId: undefined,
    nonce: undefined,
    nonceTtlMs: undefined,
  };
}

/** Whether `signature` over `base` verifies with `key` under `alg`. */
function verifies(
  alg: VerifyRequestSignatureOptions["alg"],
  key: KeyObject | Uint8Array,
  base: string,
  signature: Uint8Array,
): boolean {
  const data = utf8(base);
  if (alg === "hmac-sha256") {
    // timingSafeEqual throws on unequal lengths, so the length goes first.
    if (signature.length !== 32) return false;
    return timingSafeEqual(
      createHmac("sha256", key).update(data).digest(),
      signature,
    );
  }
  // suits() has refused bytes for any algorithm but hmac-sha256.
  if (signature.length !== 64 || key instanceof Uint8Array) return false;
  return verify(null, data, key, signature);
}

/** Whether `key` is of the kind `alg` needs. */
function suits(
  alg: VerifyRequestSignatureOptions["alg"],
  key: KeyObject | Uint8Array,
): boolean {
  if (key instanceof Uint8Array) return alg === "hmac-sha256" && key.length > 0;
  if (alg === "hmac-sha256") return key.type === "secret";
  return key.type === "public" && key.asymmetricKeyType === "ed25519";
}

/**
 * Verifies a request's signature (RFC 9421), synchronously, and its
 * `Content-Digest`. It answers what it found, and never throws for anything
 * the client sent; it throws a `TypeError` only for options that are wrong.
 *
 * Pass the URL the client addressed: the public origin and the path and
 * query as received. Behind a proxy, `req.url` is the internal one, and
 * nothing a client sends (`Host`, `X-Forwarded-*`) should choose it.
 *
 * In order, the checks are: both fields present (`signature-missing`); both
 * parse, at most 4 signatures and 8 KiB, and the one to check is chosen by
 * `tag`, or is the only one (`signature-malformed`); it covers `@method`,
 * `@target-uri`, with a body `content-digest` and `content-type`, and
 * `components` (`signature-components`); its `alg`, if any, is the one
 * expected (`signature-algorithm`); `created`, `expires`, `nonce` and
 * `keyid` are there (`signature-malformed`) and the window holds
 * (`signature-window`); `keys(keyid)` knows the key (`signature-unknown-key`);
 * the signature verifies (`signature-invalid`); the body matches its
 * digest (`signature-digest`). The signature is checked before the body is
 * hashed, so a forgery costs no hash of its body.
 *
 * On success, claim the nonce in a replay store, for `nonceTtlMs`; a nonce
 * already claimed is `signature-replay`.
 *
 * ```ts
 * const result = verifyRequestSignature(
 *   { method: req.method, url: `https://api.example.com${req.originalUrl}`, headers: req.headers, body: req.buffer },
 *   { alg: "ed25519", keys: (keyId) => partnerKeys.get(keyId) },
 * );
 * if (!result.ok) return res.status(401).json({ code: result.code, detail: result.detail });
 * if (!(await replay.claim(`sig:${result.keyId}:${result.nonce}`, result.nonceTtlMs))) return res.status(401).json({ code: "signature-replay" });
 * ```
 */
export function verifyRequestSignature(
  message: SignedMessage & {
    /** The body's bytes as received, checked against `Content-Digest`. Default: an empty body. */
    readonly body?: Uint8Array | null;
  },
  options: VerifyRequestSignatureOptions,
): SignatureVerification {
  const { alg, keys, tag } = options;
  if (alg !== "hmac-sha256" && alg !== "ed25519")
    throw new TypeError(
      `alg must be "ed25519" or "hmac-sha256", not ${JSON.stringify(alg)}`,
    );
  if (typeof keys !== "function")
    throw new TypeError("keys must be a function from a key id to its key");
  const now = readNow(options.now) / 1000;
  const maxLifetime = readSeconds(options.maxLifetime, "maxLifetime", 300);
  const skew = readSeconds(options.skew, "skew", 30);
  const body = message.body ?? new Uint8Array(0);

  const inputField = message.headers.get("signature-input");
  const signatureField = message.headers.get("signature");
  if (inputField === null || signatureField === null)
    return refuse(
      "signature-missing",
      "the request has no Signature-Input or no Signature field",
    );
  if (
    inputField.length > MAX_FIELD_LENGTH ||
    signatureField.length > MAX_FIELD_LENGTH
  )
    return refuse(
      "signature-malformed",
      `Signature-Input and Signature may have at most ${MAX_FIELD_LENGTH} characters`,
    );
  const inputs = parseSignatureInputs(inputField);
  const signatures = parseDictionary(signatureField, MAX_SIGNATURES);
  if (inputs === undefined || signatures === undefined)
    return refuse(
      "signature-malformed",
      `Signature-Input or Signature does not parse, or holds more than ${MAX_SIGNATURES} signatures`,
    );

  let label: string | undefined;
  if (tag === undefined) {
    if (inputs.size !== 1)
      return refuse(
        "signature-malformed",
        "several signatures and no tag to choose",
      );
    label = inputs.keys().next().value;
  } else {
    for (const [name, input] of inputs) {
      if (input.params.tag !== tag) continue;
      if (label !== undefined)
        return refuse(
          "signature-malformed",
          `several signatures have the tag ${JSON.stringify(tag)}`,
        );
      label = name;
    }
    if (label === undefined)
      return refuse(
        "signature-missing",
        `no signature has the tag ${JSON.stringify(tag)}`,
      );
  }
  const input = label === undefined ? undefined : inputs.get(label);
  const member = label === undefined ? undefined : signatures.get(label);
  if (input === undefined || member === undefined)
    return refuse(
      "signature-malformed",
      `Signature has no member labelled ${JSON.stringify(label)}`,
    );
  if (isInnerList(member) || !(member.value instanceof Uint8Array))
    return refuse(
      "signature-malformed",
      `the Signature member ${JSON.stringify(label)} is not a byte sequence`,
    );
  const signature = member.value;

  const required = ["@method", "@target-uri"];
  if (body.length > 0) required.push("content-digest", "content-type");
  for (const name of options.components ?? [])
    if (!required.includes(name)) required.push(name);
  const missing = required.filter((name) => !input.components.includes(name));
  if (missing.length > 0)
    return refuse(
      "signature-components",
      `the signature must cover ${missing.map((name) => JSON.stringify(name)).join(", ")}`,
    );

  const { created, expires, nonce, keyid } = input.params;
  if (input.params.alg !== undefined && input.params.alg !== alg)
    return refuse(
      "signature-algorithm",
      `the signature must use ${JSON.stringify(alg)}, not ${JSON.stringify(input.params.alg)}`,
    );
  if (
    created === undefined ||
    expires === undefined ||
    nonce === undefined ||
    keyid === undefined
  )
    return refuse(
      "signature-malformed",
      "the signature needs the parameters created, expires, nonce and keyid",
    );
  if (nonce.length === 0 || nonce.length > MAX_ID_LENGTH)
    return refuse(
      "signature-malformed",
      `the nonce must have 1 to ${MAX_ID_LENGTH} characters`,
    );
  if (
    expires < created ||
    expires - created > maxLifetime ||
    created > now + skew ||
    expires < now - skew
  )
    return refuse(
      "signature-window",
      `the signature must be valid now and for at most ${maxLifetime} seconds (created ${created}, expires ${expires}, now ${Math.floor(now)})`,
    );

  const key = keys(keyid);
  if (key === undefined || !suits(alg, key))
    return refuse(
      "signature-unknown-key",
      `the key ${JSON.stringify(keyid)} is not a live ${alg} key of this client`,
    );

  // A parsed input always carries the member as received.
  const base = buildBase(message, input.components, input.value);
  if (typeof base !== "string")
    return base.missing
      ? refuse("signature-components", base.problem)
      : refuse("signature-malformed", base.problem);
  if (!verifies(alg, key, base, signature))
    return refuse(
      "signature-invalid",
      "the signature does not verify: compare your signature base with the server's",
      base,
    );

  if (
    (body.length > 0 || input.components.includes("content-digest")) &&
    !verifyContentDigest(message.headers.get("content-digest"), body)
  )
    return refuse(
      "signature-digest",
      "Content-Digest does not match the body, or has neither sha-256 nor sha-512",
    );

  return {
    ok: true,
    keyId: keyid,
    nonce,
    nonceTtlMs: Math.max(
      MIN_NONCE_TTL_MS,
      Math.ceil((expires + skew - now) * 1000),
    ),
    code: undefined,
    detail: undefined,
    base: undefined,
  };
}
