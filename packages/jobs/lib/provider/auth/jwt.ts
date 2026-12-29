/**
 * RS256 JSON Web Tokens on WebCrypto: what a Google service-account key signs
 * to ask for an access token. Internal to `./provider/auth`.
 */

/** The header every token signed here carries. */
const HEADER_JSON = '{"alg":"RS256","typ":"JWT"}';

/** The RS256 algorithm, for import and signing. */
const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

/** The PEM label of a PKCS #8 private key, the form Google's key files use. */
const PKCS8_LABEL = "PRIVATE KEY";

/** A PKCS #8 PEM: the label's armour lines around base64, built from the label once. */
const PEM_PATTERN = new RegExp(
  `^-----BEGIN ${PKCS8_LABEL}-----([A-Za-z0-9+/=\\s]+)-----END ${PKCS8_LABEL}-----\\s*$`,
);

/** One encoder, shared. */
const ENCODER = new TextEncoder();

/** `bytes` as unpadded base64url. */
export function base64url(bytes: Uint8Array): string {
  return bytes.toBase64({ alphabet: "base64url", omitPadding: true });
}

/** Imports a PKCS #8 RSA private key, PEM-encoded, for RS256 signing. */
export async function importRsaPrivateKey(pem: string): Promise<CryptoKey> {
  const match = PEM_PATTERN.exec(pem.trim());
  if (match === null) {
    throw new TypeError(
      `The private key is not a PEM-encoded PKCS #8 key (-----BEGIN ${PKCS8_LABEL}-----)`,
    );
  }
  const der = Uint8Array.fromBase64(match[1].replace(/\s+/g, ""));
  try {
    return await crypto.subtle.importKey("pkcs8", der, RS256, false, ["sign"]);
  } catch {
    throw new TypeError("The private key could not be read as an RSA key");
  }
}

/** The RS256 signature of `input`, as unpadded base64url. */
export async function signRs256(
  input: string,
  key: CryptoKey,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    RS256.name,
    key,
    ENCODER.encode(input),
  );
  return base64url(new Uint8Array(signature));
}

/** A JWT claim's value: the JSON scalars the claims here carry. */
export type JwtClaim = string | number | boolean;

/** A compact JWT over `claims`, with the header `{"alg":"RS256","typ":"JWT"}`. */
export async function signJwtRs256(
  claims: Readonly<Record<string, JwtClaim>>,
  key: CryptoKey,
): Promise<string> {
  const input = `${base64url(ENCODER.encode(HEADER_JSON))}.${base64url(
    ENCODER.encode(JSON.stringify(claims)),
  )}`;
  return `${input}.${await signRs256(input, key)}`;
}
