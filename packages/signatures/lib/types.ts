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
 * A public or private JWK, as `jwkThumbprint()` reads it: only the members a thumbprint covers are read.
 * Not exported by name: a `JsonWebKey` is one.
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
