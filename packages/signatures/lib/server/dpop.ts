/** Checking a DPoP proof (RFC 9449 §4.3) on `node:crypto`, synchronously. */
import type { DpopVerification, VerifyDpopProofOptions } from "./types";
import { htuOf } from "../dpop";
import {
  athOf,
  MAX_ID_LENGTH,
  nowOption,
  publicJwkKey,
  secondsOption,
  splitJws,
  verifyJose,
} from "./jose";

/** An answer that refuses. */
function refuse(
  reason: string,
  code: "dpop-proof-invalid" | "dpop-key-mismatch" = "dpop-proof-invalid",
): DpopVerification {
  return {
    ok: false,
    code,
    reason: `the DPoP proof is refused: ${reason}`,
    jkt: undefined,
    jti: undefined,
    iat: undefined,
  };
}

/** `htu` of a URL, or `undefined` for one that does not parse. */
function htuOrUndefined(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    return htuOf(url);
  } catch {
    return undefined;
  }
}

/**
 * Checks a DPoP proof (RFC 9449 §4.3), synchronously: one compact JWS of
 * at most 8 KiB; header `typ` `dpop+jwt`, `alg` `EdDSA` or `ES256`, and
 * `jwk` an Ed25519 or P-256 public key with no private member; the
 * signature with that key; `jti` of 1 to 128 characters; `htm` the method
 * and `htu` the URL (query and fragment aside, both normalised); `iat` at
 * most `maxAge` seconds old and `skew` ahead; with an access token, `ath`
 * its hash; with a `jkt`, the key's thumbprint equal to it.
 *
 * It never throws for anything the client sent; on success, claim the
 * `jti` in a replay store for `maxAge` plus `skew`. A proof whose key is not
 * the token's is `dpop-key-mismatch`; every other refusal is
 * `dpop-proof-invalid`.
 *
 * ```ts
 * const result = verifyDpopProof(req.get("dpop"), {
 *   method: req.method,
 *   url: `https://api.example.com${req.originalUrl}`,
 *   accessToken,
 *   jkt: token.cnf.jkt,
 * });
 * ```
 *
 * @param proof The `DPoP` header's value; `null` or `undefined` when there is none.
 */
export function verifyDpopProof(
  proof: string | null | undefined,
  options: VerifyDpopProofOptions,
): DpopVerification {
  const now = nowOption(options.now) / 1000;
  const maxAge = secondsOption(options.maxAge, "maxAge", 300);
  const skew = secondsOption(options.skew, "skew", 30);
  const expectedHtu = htuOrUndefined(options.url);
  if (expectedHtu === undefined)
    throw new TypeError(
      `url must be the absolute URL the client addressed, not ${JSON.stringify(options.url)}`,
    );
  if (typeof proof !== "string" || proof === "")
    return refuse("the request has no DPoP header");
  if (proof.includes(","))
    return refuse("the request has more than one DPoP header");

  const jws = splitJws(proof);
  if (typeof jws === "string") return refuse(jws);
  const { header, payload } = jws;
  if (header.typ !== "dpop+jwt") return refuse('its typ is not "dpop+jwt"');
  if (header.alg !== "EdDSA" && header.alg !== "ES256")
    return refuse('its alg is not "EdDSA" or "ES256"');
  const jwk = publicJwkKey(header.jwk);
  if (typeof jwk === "string") return refuse(jwk);
  if (!verifyJose(header.alg, jwk.key, jws.signingInput, jws.signature))
    return refuse("its signature does not verify with its jwk");

  const { jti, htm, htu, iat, ath } = payload;
  if (typeof jti !== "string" || jti === "" || jti.length > MAX_ID_LENGTH)
    return refuse(`its jti must have 1 to ${MAX_ID_LENGTH} characters`);
  if (htm !== options.method)
    return refuse(`its htm is not ${JSON.stringify(options.method)}`);
  if (htuOrUndefined(htu) !== expectedHtu)
    return refuse(`its htu is not ${JSON.stringify(expectedHtu)}`);
  if (typeof iat !== "number" || !Number.isFinite(iat))
    return refuse("its iat is not a number");
  if (iat < now - maxAge || iat > now + skew)
    return refuse(
      `its iat must be within the last ${maxAge} seconds (iat ${iat}, now ${Math.floor(now)})`,
    );
  if (options.accessToken !== undefined && ath !== athOf(options.accessToken))
    return refuse("its ath is not the hash of the access token");
  if (options.jkt !== undefined && jwk.thumbprint !== options.jkt)
    return refuse(
      "its key is not the one the access token is bound to",
      "dpop-key-mismatch",
    );
  return {
    ok: true,
    jkt: jwk.thumbprint,
    jti,
    iat,
    code: undefined,
    reason: undefined,
  };
}
