/** Compact JWS (RFC 7515) checked on `node:crypto`, synchronously, for DPoP proofs and client assertions. */
import type { KeyObject } from "node:crypto";
import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { fromBase64Url } from "../bytes";
import { thumbprintInput } from "../thumbprint";

/** The longest compact JWS read. */
export const MAX_JWS_LENGTH = 8192;

/** The longest `jti` or nonce accepted. */
export const MAX_ID_LENGTH = 128;

const DECODER = new TextDecoder("utf-8", { fatal: true });

/** A compact JWS, split and decoded, its signature not yet checked. */
export interface Jws {
  /** The protected header. */
  readonly header: Record<string, unknown>;
  /** The claims. */
  readonly payload: Record<string, unknown>;
  /** What was signed: the first two parts and the dot between them. */
  readonly signingInput: Uint8Array;
  /** The signature's bytes. */
  readonly signature: Uint8Array;
}

/** A JSON object from base64url, or `undefined`. */
function jsonPart(text: string): Record<string, unknown> | undefined {
  const bytes = fromBase64Url(text);
  if (bytes === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(DECODER.decode(bytes));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Splits a compact JWS, or answers why it is not one. */
export function splitJws(token: string): Jws | string {
  if (token.length > MAX_JWS_LENGTH) return "it is too long";
  const first = token.indexOf(".");
  const second = token.indexOf(".", first + 1);
  if (first < 0 || second < 0 || token.includes(".", second + 1))
    return "it is not one JWT of three parts";
  const header = jsonPart(token.slice(0, first));
  const payload = jsonPart(token.slice(first + 1, second));
  const signature = fromBase64Url(token.slice(second + 1));
  if (header === undefined || payload === undefined || signature === undefined)
    return "a part is not base64url JSON";
  return {
    header,
    payload,
    signingInput: Buffer.from(token.slice(0, second), "ascii"),
    signature,
  };
}

/** Whether `signature` over `input` verifies with `key` under JOSE algorithm `alg` (`EdDSA` or `ES256`). */
export function verifyJose(
  alg: unknown,
  key: KeyObject,
  input: Uint8Array,
  signature: Uint8Array,
): boolean {
  // Both algorithms give 64 bytes: Ed25519's R||S, and ES256's raw r||s.
  if (signature.length !== 64) return false;
  if (alg === "EdDSA") {
    if (key.asymmetricKeyType !== "ed25519") return false;
    return verify(null, input, key, signature);
  }
  if (alg === "ES256") {
    if (
      key.asymmetricKeyType !== "ec" ||
      key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    )
      return false;
    // JWS carries r||s; node:crypto's default reading is DER, which fails it.
    return verify(
      "sha256",
      input,
      { key, dsaEncoding: "ieee-p1363" },
      signature,
    );
  }
  return false;
}

/** The members a public JWK of each accepted kind may have that matter. */
const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "k", "oth"] as const;

/**
 * A public key from a JWK a proof carries: OKP Ed25519 or EC P-256, with no
 * private member (`createPublicKey` would take a private JWK and derive its
 * public half, so the check is ours). Answers the key and its RFC 7638
 * thumbprint, or why it is refused.
 */
export function publicJwkKey(
  jwk: unknown,
): { key: KeyObject; thumbprint: string } | string {
  if (typeof jwk !== "object" || jwk === null || Array.isArray(jwk))
    return "its jwk is missing";
  const record = jwk as Record<string, unknown>;
  for (const member of PRIVATE_MEMBERS)
    if (member in record) return "its jwk holds a private key";
  const okp =
    record.kty === "OKP" &&
    record.crv === "Ed25519" &&
    typeof record.x === "string" &&
    record.x.length === 43;
  const ec =
    record.kty === "EC" &&
    record.crv === "P-256" &&
    typeof record.x === "string" &&
    record.x.length === 43 &&
    typeof record.y === "string" &&
    record.y.length === 43;
  if (!okp && !ec) return "its jwk is not an Ed25519 or a P-256 public key";
  let key: KeyObject;
  try {
    key = createPublicKey({
      key: okp
        ? { kty: "OKP", crv: "Ed25519", x: record.x as string }
        : {
            kty: "EC",
            crv: "P-256",
            x: record.x as string,
            y: record.y as string,
          },
      format: "jwk",
    });
  } catch {
    return "its jwk is not a valid key";
  }
  return { key, thumbprint: syncThumbprint(record) };
}

/** RFC 7638's thumbprint, synchronously. */
export function syncThumbprint(jwk: Record<string, unknown>): string {
  return createHash("sha256").update(thumbprintInput(jwk)).digest("base64url");
}

/** Base64url SHA-256 of an access token's ASCII: a DPoP proof's `ath`. */
export function athOf(token: string): string {
  return createHash("sha256").update(token, "ascii").digest("base64url");
}

/** The clock option, checked. */
export function nowOption(now: unknown): number {
  if (now === undefined) return Date.now();
  if (typeof now !== "number" || !Number.isFinite(now))
    throw new TypeError(
      `now must be a time in milliseconds since the epoch, not ${String(now)}`,
    );
  return now;
}

/** A non-negative number of seconds, checked, or its default. */
export function secondsOption(
  value: unknown,
  name: string,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !(value >= 0) || !Number.isFinite(value))
    throw new TypeError(
      `${name} must be a number of seconds, 0 or more, not ${String(value)}`,
    );
  return value;
}
