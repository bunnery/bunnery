/** `./client`'s public types, in one module. */
import type { SignRequestOptions } from "../types";

/** How `signRequests()` signs each request a client sends: `signRequest()`'s options, less the ones that differ per request. */
export type SignRequestsOptions = Omit<SignRequestOptions, "nonce" | "now">;

/** The key `dpop()` proves possession of. */
export interface DpopOptions {
  /**
   * The DPoP key pair: Ed25519 or ECDSA P-256, its private half best
   * non-extractable. Keep the same pair for as long as the tokens bound to
   * it live: a new pair is refused for them.
   */
  readonly key: CryptoKeyPair;
}

/** How `withContentDigest()` digests a body. */
export interface WithContentDigestOptions {
  /** `"sha-256"` or `"sha-512"`. Default: `"sha-256"`. */
  readonly algorithm?: "sha-256" | "sha-512";
}
