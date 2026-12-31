/**
 * One replay store for better-auth's DPoP checks and for the app's own: a
 * `{ claim(id, ttlMs) }` store (@bunnery/signatures' `replayStore(cache)` or
 * `memoryReplayStore()`, @bunnery/encryption's) as better-auth's
 * `DpopReplayStore`.
 */
import type { DpopReplayStore } from "@better-auth/core/oauth2";

/**
 * Where better-auth's DPoP proof keys go in the shared store: a kind of its
 * own, so they never meet the ids the app's own checks claim.
 */
const KEY_PREFIX = "dpop:better-auth:";

/** The store {@link dpopReplayStore} adapts: one atomic claim per id. */
interface ClaimStore {
  /** Keeps `id` for `ttlMs` ms; `true` when it was new, `false` when seen. */
  readonly claim: (id: string, ttlMs: number) => boolean | Promise<boolean>;
}

/**
 * better-auth's `DpopReplayStore` over a replay store that claims ids:
 * @bunnery/signatures' `replayStore(cache)` (shared by every process on the
 * same @bunnery/cache backend) or `memoryReplayStore()` (one process), or
 * @bunnery/encryption's. So a better-auth resource server
 * (`verifyDpopProof({ replayStore })`, `enforceDpopBinding`) and the app's
 * own signature and DPoP checks keep their used proofs in one place.
 *
 * ```ts
 * import { dpopReplayStore } from "@bunnery/auth";
 * import { replayStore } from "@bunnery/signatures/server";
 * import { verifyDpopProof } from "@better-auth/core/oauth2";
 *
 * const replay = replayStore(cache);
 * await verifyDpopProof({ proofJwt, method, url, replayStore: dpopReplayStore(replay) });
 * ```
 *
 * - **A proof is reserved once**: better-auth's key (a hash of the proof's
 *   key thumbprint, method, URL and `jti`) is claimed under
 *   `dpop:better-auth:<key>`, kept until the proof's `expiresAt`. A second
 *   use answers `false`, and better-auth refuses the proof.
 * - **The time left** is measured against better-auth's own `now`, so its
 *   clock decides, as it does for the proof's age; a proof whose window has
 *   already closed is still claimed, for one second.
 * - **A store that fails** (its backend down, a full memory store) makes
 *   `reserve` reject with the store's error, and better-auth's check with it:
 *   the proof is refused, never let through unchecked.
 *
 * @param store The replay store to keep better-auth's proofs in.
 * @returns A `DpopReplayStore` for better-auth's `replayStore` option.
 * @throws {TypeError} when `store` has no `claim` function.
 */
export function dpopReplayStore(store: ClaimStore): DpopReplayStore {
  const claim: ClaimStore["claim"] | undefined =
    typeof store === "object" && store !== null ? store.claim : undefined;
  if (typeof claim !== "function")
    throw new TypeError(
      "dpopReplayStore(store): store must be a replay store with a claim(id, ttlMs) function, such as replayStore(cache) from @bunnery/signatures/server",
    );
  return {
    reserve: ({ key, expiresAt, now }) => {
      const left = Math.ceil(expiresAt.getTime() - now.getTime());
      return store.claim(
        KEY_PREFIX + key,
        // A window already closed (or a date that is not one) is held a second.
        left > 0 ? left : 1000,
      );
    },
  };
}
