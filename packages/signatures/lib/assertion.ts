/** `private_key_jwt` client assertions (RFC 7523), made on WebCrypto. */
import type { ClientAssertionOptions } from "./types";
import {
  checkLifetime,
  joseAlgorithmOf,
  readNow,
  randomId,
  signJws,
} from "./jose";

/**
 * A client assertion (RFC 7523 §2.2): a JWT the client signs with its
 * private key to authenticate at a token endpoint, in place of a secret.
 * Send it as `client_assertion`, with `client_assertion_type`
 * `urn:ietf:params:oauth:client-assertion-type:jwt-bearer`. Its `iss` and
 * `sub` are the client id, its `aud` the token endpoint, and its `jti` is
 * accepted once.
 *
 * ```ts
 * const assertion = await createClientAssertion({ key: privateKey, clientId: "orders-app", audience: "https://api.example.com/oauth/token", keyId: "k1" });
 * ```
 *
 * Ed25519 signs as `EdDSA`, ECDSA P-256 as `ES256`; another key is a
 * `TypeError`. `lifetime` over 300 seconds is a `RangeError`.
 */
export async function createClientAssertion(
  options: ClientAssertionOptions,
): Promise<string> {
  const { key, clientId, audience, keyId } = options;
  if (typeof clientId !== "string" || clientId === "")
    throw new TypeError("clientId must be the OAuth client_id");
  if (typeof audience !== "string" || audience === "")
    throw new TypeError("audience must be the token endpoint's URL");
  const lifetime = checkLifetime(options.lifetime ?? 60, "lifetime");
  const iat = Math.floor(readNow(options.now) / 1000);
  const alg = joseAlgorithmOf(key);
  return signJws(
    key,
    keyId === undefined ? { alg, typ: "JWT" } : { alg, typ: "JWT", kid: keyId },
    {
      iss: clientId,
      sub: clientId,
      aud: audience,
      iat,
      exp: iat + lifetime,
      jti: randomId(),
    },
  );
}
