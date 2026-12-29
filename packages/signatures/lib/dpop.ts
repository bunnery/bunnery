/** DPoP proofs (RFC 9449), made on WebCrypto. */
import type { DpopProofOptions } from "./types";
import { toBase64Url, utf8 } from "./bytes";
import { joseAlgorithmOf, readNow, randomId, signJws } from "./jose";

/**
 * The `htu` of a URL (RFC 9449 §4.2): the URL without its query and
 * fragment, after `new URL()`'s normalisation (host in lower case, default
 * port dropped, dot segments removed).
 */
export function htuOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
}

/**
 * A DPoP proof (RFC 9449 §4): a JWT signed with the key pair whose public
 * half it carries, for one request. Send it in the `DPoP` header, once: each
 * proof has its own `jti`, which the server accepts once.
 *
 * At the token endpoint, leave out `accessToken`; the token that comes back
 * is bound to this key (`cnf.jkt`). On each API call, pass the token, which
 * goes in `Authorization: DPoP <token>`.
 *
 * ```ts
 * const key = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
 * const proof = await createDpopProof({ key, method: "GET", url: "https://api.example.com/orders", accessToken });
 * await fetch("https://api.example.com/orders", { headers: { authorization: `DPoP ${accessToken}`, dpop: proof } });
 * ```
 *
 * The key may be non-extractable: only the public half is exported. Ed25519
 * signs as `EdDSA`, ECDSA P-256 as `ES256`; another key is a `TypeError`.
 */
export async function createDpopProof(
  options: DpopProofOptions,
): Promise<string> {
  const { key, method, url, accessToken } = options;
  joseAlgorithmOf(key.privateKey);
  if (typeof method !== "string" || method === "")
    throw new TypeError("method must be the request's method");
  const exported = await crypto.subtle.exportKey("jwk", key.publicKey);
  const jwk =
    exported.kty === "EC"
      ? { kty: "EC", crv: exported.crv, x: exported.x, y: exported.y }
      : { kty: "OKP", crv: exported.crv, x: exported.x };
  const payload: Record<string, string | number> = {
    jti: randomId(),
    htm: method,
    htu: htuOf(url),
    iat: Math.floor(readNow(options.now) / 1000),
  };
  if (accessToken !== undefined) {
    const digest = await crypto.subtle.digest("SHA-256", utf8(accessToken));
    payload.ath = toBase64Url(new Uint8Array(digest));
  }
  return signJws(
    key.privateKey,
    { typ: "dpop+jwt", alg: joseAlgorithmOf(key.privateKey), jwk },
    payload,
  );
}
