/** `./server`'s public types, in one module. */
import type { KeyObject } from "node:crypto";

/**
 * Why a request signature was refused: the codes an API answers with.
 * `signature-replay` is the caller's, after it claims the nonce.
 */
export type SignatureProblem =
  | "signature-missing"
  | "signature-malformed"
  | "signature-components"
  | "signature-algorithm"
  | "signature-window"
  | "signature-unknown-key"
  | "signature-invalid"
  | "signature-digest"
  | "signature-replay";

/** How `verifyRequestSignature()` checks a request. */
export interface VerifyRequestSignatureOptions {
  /** The one algorithm the client signs with; a signature whose `alg` parameter names another is refused. */
  readonly alg: "hmac-sha256" | "ed25519";
  /**
   * The key a `keyid` names, or `undefined` for one that is unknown,
   * revoked or not yet valid: for `"ed25519"` a public Ed25519 `KeyObject`,
   * for `"hmac-sha256"` the secret's bytes or a secret `KeyObject`. Called
   * once per request, after the cheap checks.
   */
  readonly keys: (keyId: string) => KeyObject | Uint8Array | undefined;
  /** Picks the signature whose `tag` parameter is this. Default: none, and the request must carry exactly one signature. */
  readonly tag?: string;
  /** Components required besides `@method`, `@target-uri` and, with a body, `content-digest` and `content-type`. Default: none. */
  readonly components?: readonly string[];
  /** The time to check at, in milliseconds since the epoch. Default: `Date.now()`. */
  readonly now?: number;
  /** The most seconds from `created` to `expires`. Default: 300. */
  readonly maxLifetime?: number;
  /** The clock difference allowed, in seconds, at either end of the window. Default: 30. */
  readonly skew?: number;
}

/** What `verifyRequestSignature()` answers. Every member is present; those that do not apply are `undefined`. */
export type SignatureVerification =
  | {
      /** The signature verified, and so did the digest. */
      readonly ok: true;
      /** The key that made it. */
      readonly keyId: string;
      /** The nonce to claim, once, in a replay store; a nonce seen before is `signature-replay`. */
      readonly nonce: string;
      /** How long to keep the nonce: until `expires` plus the skew, and at least 10 minutes. */
      readonly nonceTtlMs: number;
      /** Unset on success. */
      readonly code: undefined;
      /** Unset on success. */
      readonly detail: undefined;
      /** Unset on success. */
      readonly base: undefined;
    }
  | {
      /** The request is refused. */
      readonly ok: false;
      /** Why, as a code. */
      readonly code: SignatureProblem;
      /** Why, in a sentence for the developer of the calling client. */
      readonly detail: string;
      /**
       * For `signature-invalid`, the signature base the server built, for
       * a client to compare with its own. Show it to a client in
       * development only: it says which URL and fields the server saw.
       */
      readonly base: string | undefined;
      /** Unset on failure. */
      readonly keyId: undefined;
      /** Unset on failure. */
      readonly nonce: undefined;
      /** Unset on failure. */
      readonly nonceTtlMs: undefined;
    };

/** How `verifyDpopProof()` checks a proof. */
export interface VerifyDpopProofOptions {
  /** The request's method; the proof's `htm` must equal it. */
  readonly method: string;
  /** The URL the client addressed (the public origin and the path); the proof's `htu` must name it, query and fragment aside. */
  readonly url: string;
  /** The access token the request carries; the proof's `ath` must be its hash. Default: none, as at the token endpoint, and `ath` is not read. */
  readonly accessToken?: string;
  /** The thumbprint the token is bound to (`cnf.jkt`); the proof's key must have it. Default: none. */
  readonly jkt?: string;
  /** The time to check at, in milliseconds since the epoch. Default: `Date.now()`. */
  readonly now?: number;
  /** The oldest a proof's `iat` may be, in seconds. Default: 300. */
  readonly maxAge?: number;
  /** How far in the future its `iat` may be, in seconds. Default: 30. */
  readonly skew?: number;
}

/** What `verifyDpopProof()` answers. Every member is present; those that do not apply are `undefined`. */
export type DpopVerification =
  | {
      /** The proof is good. */
      readonly ok: true;
      /** Its key's RFC 7638 thumbprint: what a token issued now binds to (`cnf.jkt`). */
      readonly jkt: string;
      /** Its `jti`, to claim once in a replay store. */
      readonly jti: string;
      /** Its `iat`, in seconds since the epoch. */
      readonly iat: number;
      /** Unset on success. */
      readonly code: undefined;
      /** Unset on success. */
      readonly reason: undefined;
    }
  | {
      /** The proof is refused. */
      readonly ok: false;
      /** `dpop-key-mismatch` when the proof is good but its key is not the token's; otherwise `dpop-proof-invalid`. */
      readonly code: "dpop-proof-invalid" | "dpop-key-mismatch";
      /** Why, in a few words for the developer of the calling client. */
      readonly reason: string;
      /** Unset on failure. */
      readonly jkt: undefined;
      /** Unset on failure. */
      readonly jti: undefined;
      /** Unset on failure. */
      readonly iat: undefined;
    };

/** How `verifyClientAssertion()` checks a client assertion. */
export interface VerifyClientAssertionOptions {
  /** The client it must be for: its `iss` and `sub`. */
  readonly clientId: string;
  /** The audiences accepted: the token endpoint's URL and, optionally, the server's issuer identifier. */
  readonly audience: string | readonly string[];
  /** The client's live public keys (Ed25519 or P-256), each with its id. A `kid` must name one; without a `kid`, each is tried. */
  readonly keys: readonly { readonly keyId: string; readonly key: KeyObject }[];
  /** The time to check at, in milliseconds since the epoch. Default: `Date.now()`. */
  readonly now?: number;
  /** The most seconds an assertion may live, from `iat` (or now) to `exp`. Default: 300. */
  readonly maxLifetime?: number;
  /** The clock difference allowed, in seconds. Default: 30. */
  readonly skew?: number;
}

/** What `verifyClientAssertion()` answers. Every member is present; those that do not apply are `undefined`. */
export type AssertionVerification =
  | {
      /** The assertion is good. */
      readonly ok: true;
      /** The id of the key that signed it. */
      readonly keyId: string;
      /** Its `jti`, to claim once in a replay store. */
      readonly jti: string;
      /** Its `exp`, in seconds since the epoch: keep the `jti` until then, plus the skew. */
      readonly exp: number;
      /** Unset on success. */
      readonly reason: undefined;
    }
  | {
      /** The assertion is refused. */
      readonly ok: false;
      /** Why, in a few words for the developer of the calling client. */
      readonly reason: string;
      /** Unset on failure. */
      readonly keyId: undefined;
      /** Unset on failure. */
      readonly jti: undefined;
      /** Unset on failure. */
      readonly exp: undefined;
    };

/** How big `memoryReplayStore()` may grow. */
export interface MemoryReplayStoreOptions {
  /** The most ids kept at once. When it is full of ids still live, a claim throws: a replay is never let through. Default: 100,000. */
  readonly max?: number;
}

/**
 * The part of a `@bunnery/cache` `Cache` that `replayStore()` uses: a
 * counter under a name of its own.
 */
export interface CounterCache {
  /** A part of the cache whose keys are apart from the others. */
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- a method accepts a cache typed with its own keys; a property would refuse it
  namespace(name: string): {
    /** Adds `by` to a counter in one atomic step, and answers the new total. `ttl` (ms) is set when the counter is created. */
    // eslint-disable-next-line @typescript-eslint/method-signature-style -- as above
    increment(
      key: string,
      by?: number,
      options?: { ttl?: number },
    ): Promise<number>;
  };
}
