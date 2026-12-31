/** JWK thumbprints (RFC 7638). */
import type { ThumbprintJwk } from "./types";
import { toBase64Url, utf8 } from "./bytes";

/** The members a key's thumbprint covers, by key type, in lexicographic order (RFC 7638 §3.2; OKP from RFC 8037 §2). */
const REQUIRED: Readonly<Record<string, readonly (keyof ThumbprintJwk)[]>> = {
  EC: ["crv", "kty", "x", "y"],
  OKP: ["crv", "kty", "x"],
  RSA: ["e", "kty", "n"],
};

/**
 * The JSON a thumbprint hashes: the required members only, in lexicographic
 * order, with no whitespace (RFC 7638 §3). Throws a `TypeError` for another
 * key type or a member that is missing or not a string.
 */
export function thumbprintInput(jwk: ThumbprintJwk): string {
  const kty = jwk.kty;
  const members = typeof kty === "string" ? REQUIRED[kty] : undefined;
  if (members === undefined)
    throw new TypeError(
      `a JWK thumbprint needs a key of type OKP, EC or RSA, not ${JSON.stringify(kty)}`,
    );
  let json = "{";
  for (const name of members) {
    // Read from JavaScript or JSON, a member may be of any type: checked here.
    const value = jwk[name];
    if (typeof value !== "string")
      throw new TypeError(
        `a ${kty} JWK needs the member "${name}" as a string`,
      );
    json += `${json.length > 1 ? "," : ""}"${name}":${JSON.stringify(value)}`;
  }
  return `${json}}`;
}

/**
 * The JWK SHA-256 thumbprint of a key (RFC 7638), base64url without padding:
 * a key's fingerprint, the same for its public and private halves. It is
 * what a DPoP-bound token's `cnf.jkt` holds (RFC 9449 §6.1), and it can serve
 * as a registered key's id.
 *
 * Runs on WebCrypto, in a browser and in Bun. Keys of type `OKP` (Ed25519),
 * `EC` and `RSA`; anything else is a `TypeError`.
 *
 * ```ts
 * await jwkThumbprint({ kty: "EC", crv: "P-256", x: "l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs", y: "9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA" });
 * // "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I"
 * ```
 */
export async function jwkThumbprint(jwk: ThumbprintJwk): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    utf8(thumbprintInput(jwk)),
  );
  return toBase64Url(new Uint8Array(digest));
}
