/** Compact JWS (RFC 7515) made on WebCrypto, for DPoP proofs and client assertions. */
import { toBase64Url, utf8 } from "./bytes";

/** A JOSE algorithm this package makes and checks. */
export type JoseAlgorithm = "EdDSA" | "ES256";

/** The JOSE algorithm of a WebCrypto key: Ed25519 is `EdDSA`, ECDSA P-256 is `ES256`. */
export function joseAlgorithmOf(key: CryptoKey): JoseAlgorithm {
  const algorithm = key.algorithm;
  // An ECDSA key's algorithm is an EcKeyAlgorithm, which names its curve.
  const namedCurve =
    "namedCurve" in algorithm && typeof algorithm.namedCurve === "string"
      ? algorithm.namedCurve
      : undefined;
  if (algorithm.name === "Ed25519") return "EdDSA";
  if (algorithm.name === "ECDSA" && namedCurve === "P-256") return "ES256";
  throw new TypeError(
    `the key must be an Ed25519 or an ECDSA P-256 key, not ${algorithm.name}${namedCurve ? ` ${namedCurve}` : ""}`,
  );
}

/** Base64url of `value` as JSON. */
function part(value: object): string {
  return toBase64Url(utf8(JSON.stringify(value)));
}

/**
 * Signs `payload` with `key` as a compact JWS. An ES256 signature is
 * WebCrypto's raw `r||s`, which is what JWS uses.
 */
export async function signJws(
  key: CryptoKey,
  header: object,
  payload: object,
): Promise<string> {
  const alg = joseAlgorithmOf(key);
  const input = `${part(header)}.${part(payload)}`;
  const signature = await crypto.subtle.sign(
    alg === "EdDSA" ? { name: "Ed25519" } : { name: "ECDSA", hash: "SHA-256" },
    key,
    utf8(input),
  );
  return `${input}.${toBase64Url(new Uint8Array(signature))}`;
}

/** 128 random bits, base64url: 22 characters. */
export function randomId(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

/** `seconds` checked to be a whole number from 1 to 300. */
export function checkLifetime(seconds: unknown, name: string): number {
  if (
    typeof seconds !== "number" ||
    !Number.isInteger(seconds) ||
    seconds < 1 ||
    seconds > 300
  )
    throw new RangeError(
      `${name} must be a whole number of seconds from 1 to 300, not ${String(seconds)}`,
    );
  return seconds;
}

/** `now` checked, or the clock. */
export function readNow(now: unknown): number {
  if (now === undefined) return Date.now();
  if (typeof now !== "number" || !Number.isFinite(now))
    throw new TypeError(
      `now must be a time in milliseconds since the epoch, not ${String(now)}`,
    );
  return now;
}
