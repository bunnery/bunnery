/**
 * The hosted CAPTCHAs' replay cache: a token is judged once. A local map
 * of `sha256(token)` (its first 16 bytes) for the token's lifetime, plus,
 * when there is one, the engine's shared store (one atomic `increment` on
 * `captcha:<hash>`, as the proof of work marks its salts), so a token is
 * single use across processes too. The providers refuse a reused token
 * themselves, but Turnstile's check is eventually consistent: two
 * submissions within about 5 s can both pass there.
 *
 * Two verifications of one token at once: the second waits for the
 * first, then counts as a replay.
 */
import { createHash } from "node:crypto";
import type { SharedStateStore } from "../engine/shared";

/** Options for {@link replayCache}. */
export interface ReplayCacheOptions {
  /** How long a token is remembered, in ms: the provider's token lifetime. */
  readonly lifetimeMs: number;
  /** The most tokens remembered locally; past it the oldest is forgotten first. */
  readonly max: number;
  /** The shared store, or `undefined` for the local cache alone. */
  readonly store: Pick<SharedStateStore, "increment"> | undefined;
  /** How long the shared check may take, in ms, before the local cache decides alone. */
  readonly storeTimeoutMs: number;
  /** The clock, epoch ms. */
  readonly now: () => number;
  /** The store key's prefix, such as `captcha:`. */
  readonly prefix: string;
}

/** One token's claim on the cache. */
export interface ReplayClaim {
  /** Whether the token was seen before (here, in flight, or in the shared store). */
  readonly replayed: boolean;
  /** Forgets the token, so its client may send it again (the provider could not judge it). */
  readonly release: () => void;
  /** Ends the claim, waking a verification of the same token that waits for it. */
  readonly settle: () => void;
}

/** A claim that is a replay. */
const REPLAYED: ReplayClaim = {
  replayed: true,
  release: () => undefined,
  settle: () => undefined,
};

/** A replay cache for one provider. */
export interface ReplayCache {
  /** Claims `token`: a replay when it was claimed before and not released. */
  claim: (token: string) => Promise<ReplayClaim>;
}

/** Builds a {@link ReplayCache}. */
export function replayCache(options: ReplayCacheOptions): ReplayCache {
  const { lifetimeMs, max, store, storeTimeoutMs, now, prefix } = options;
  /** Token hashes, with when they may be forgotten, oldest first. */
  const seen = new Map<string, number>();
  /** Verifications in flight, by token hash. */
  const inflight = new Map<string, Promise<void>>();

  /** Marks `hash` in the shared store: `true` when it was there already. */
  const sharedSeen = async (hash: string): Promise<boolean> => {
    if (store === undefined) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const count = await Promise.race([
        store.increment(prefix + hash, 1, lifetimeMs),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("timed out")),
            storeTimeoutMs,
          );
        }),
      ]);
      return count > 1;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    async claim(token) {
      const hash = createHash("sha256")
        .update(token)
        .digest("hex")
        .slice(0, 32);
      const pending = inflight.get(hash);
      if (pending !== undefined) {
        await pending;
        return REPLAYED;
      }
      const time = now();
      // Forget expired tokens, and the oldest past `max`.
      for (const [key, until] of seen) {
        if (until > time && seen.size < max) break;
        seen.delete(key);
      }
      const until = seen.get(hash);
      if (until !== undefined && until > time) return REPLAYED;
      seen.delete(hash);
      seen.set(hash, time + lifetimeMs);
      let wake: () => void = () => undefined;
      inflight.set(
        hash,
        new Promise<void>((resolve) => {
          wake = resolve;
        }),
      );
      const settle = () => {
        inflight.delete(hash);
        wake();
      };
      if (await sharedSeen(hash)) {
        settle();
        return REPLAYED;
      }
      return {
        replayed: false,
        release() {
          seen.delete(hash);
          if (store !== undefined) {
            store.increment(prefix + hash, -1, lifetimeMs).catch(() => 0);
          }
        },
        settle,
      };
    },
  };
}
