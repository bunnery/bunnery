/** The root entry's public types, in one module. */

/**
 * What a signature base is built from: a request's method, its target URI
 * and its fields. A `Request` is one. On a server, `url` must be the URL the
 * client addressed (the public origin and the request target as received),
 * not the one a proxy forwarded to.
 */
export interface SignedMessage {
  /** The request method, as sent (`"POST"`). */
  readonly method: string;
  /** The absolute target URI, `https://api.example.com/orders?page=2`. */
  readonly url: string;
  /** The request's fields; `get` answers several instances joined by `", "`, as `Headers` does. */
  readonly headers: { readonly get: (name: string) => string | null };
}

/**
 * A signature's parameters (RFC 9421 §2.3), under the RFC's own names. None
 * is required by the RFC; a verifier states which it needs.
 */
export interface SignatureParams {
  /** When the signature was made, in seconds since the epoch. */
  readonly created?: number;
  /** When it stops being valid, in seconds since the epoch. */
  readonly expires?: number;
  /** A random value used once, so a verifier can refuse a replay. */
  readonly nonce?: string;
  /** Which key made it. */
  readonly keyid?: string;
  /** The algorithm, from the HTTP Signature Algorithms registry (`"ed25519"`). */
  readonly alg?: string;
  /** What the signature is for, named by the application (`"partner"`); it chooses among several signatures. */
  readonly tag?: string;
}

/**
 * One member of a `Signature-Input` field: the components a signature
 * covers, in order, and its parameters.
 */
export interface SignatureInput {
  /** The covered components, in order: derived ones (`"@method"`) and field names in lower case (`"content-type"`). */
  readonly components: readonly string[];
  /** The signature's parameters. */
  readonly params: SignatureParams;
  /**
   * The member's value serialised, without its label: the inner list with
   * every parameter in the order it was written, unknown ones included. It
   * is the `@signature-params` line of the signature base. Set by
   * `parseSignatureInput()`; without it, the base serialises `components`
   * and `params`.
   */
  readonly value?: string;
}

/**
 * A public or private JWK, as `jwkThumbprint()` reads it: only the members a
 * thumbprint covers are read, so a `JsonWebKey` from
 * `crypto.subtle.exportKey("jwk", key)` is one, as is a key read from JSON.
 */
export interface ThumbprintJwk {
  /** The key type: `"OKP"`, `"EC"` or `"RSA"`. */
  readonly kty?: string;
  /** The curve, for `OKP` and `EC`. */
  readonly crv?: string;
  /** The public x coordinate, for `OKP` and `EC`. */
  readonly x?: string;
  /** The public y coordinate, for `EC`. */
  readonly y?: string;
  /** The public exponent, for `RSA`. */
  readonly e?: string;
  /** The modulus, for `RSA`. */
  readonly n?: string;
}

/** How `signRequest()` signs. */
export interface SignRequestOptions {
  /** The algorithm: `"ed25519"` (recommended: the server holds only the public key) or `"hmac-sha256"` (a secret both sides hold). */
  readonly alg: "hmac-sha256" | "ed25519";
  /**
   * The signing key: for `"ed25519"`, a private Ed25519 `CryptoKey`; for
   * `"hmac-sha256"`, the shared secret's bytes (at least 32) or an HMAC
   * SHA-256 `CryptoKey`. A non-extractable `CryptoKey` works.
   */
  readonly key: CryptoKey | Uint8Array;
  /** The key's id, as the server registered it; sent as the `keyid` parameter. */
  readonly keyId: string;
  /** What the signature is for (`"partner"`), sent as the `tag` parameter; a server that names one picks this signature by it. Default: none. */
  readonly tag?: string;
  /**
   * Components to cover besides the defaults: `@method`, `@target-uri`
   * and, when the request has a body, `content-digest` and `content-type`.
   * Field names in lower case (`"authorization"`). Default: none.
   */
  readonly components?: readonly string[];
  /** The label in `Signature-Input` and `Signature`; it carries no meaning. Default: `"sig1"`. */
  readonly label?: string;
  /** Seconds from `created` to `expires`, 1 to 300. Default: 60. */
  readonly lifetime?: number;
  /** The `nonce` parameter. Default: 128 random bits, base64url. */
  readonly nonce?: string;
  /** The time to sign at, in milliseconds since the epoch. Default: `Date.now()`. */
  readonly now?: number;
}

/** How `createDpopProof()` makes a DPoP proof. */
export interface DpopProofOptions {
  /** The DPoP key pair: Ed25519 (`EdDSA`) or ECDSA P-256 (`ES256`). The private half may be non-extractable; the public half must export. */
  readonly key: CryptoKeyPair;
  /** The request's method, `htm` (`"POST"`). */
  readonly method: string;
  /** The URL the request goes to, `htu`; its query and fragment are left out. */
  readonly url: string;
  /** The access token the request carries, hashed into `ath`. Default: none, as at the token endpoint. */
  readonly accessToken?: string;
  /** The time to sign at, in milliseconds since the epoch. Default: `Date.now()`. */
  readonly now?: number;
}

/** How `createClientAssertion()` makes a `private_key_jwt` client assertion. */
export interface ClientAssertionOptions {
  /** The client's private key: Ed25519 (`EdDSA`) or ECDSA P-256 (`ES256`) `CryptoKey`. */
  readonly key: CryptoKey;
  /** The OAuth `client_id`: the assertion's `iss` and `sub`. */
  readonly clientId: string;
  /** Who it is for, `aud`: the token endpoint's URL. */
  readonly audience: string;
  /** The registered key's id, sent as `kid`. Default: none, and the server tries each of the client's keys. */
  readonly keyId?: string;
  /** Seconds until it expires, 1 to 300. Default: 60. */
  readonly lifetime?: number;
  /** The time to sign at, in milliseconds since the epoch. Default: `Date.now()`. */
  readonly now?: number;
}

/** Remembers the nonces and `jti`s already used, so each is accepted once. */
export interface ReplayStore {
  /**
   * Keeps `id` for `ttlMs` milliseconds. Answers `true` when it was not
   * there, and `false` when it was. It must be one atomic step: of two calls
   * with the same id at the same moment, in any process, one gets `true`.
   * A store that cannot answer throws, and the caller refuses the request.
   */
  readonly claim: (id: string, ttlMs: number) => boolean | Promise<boolean>;
}
