/** Where the nonces and `jti`s already used are kept. */
import type { ReplayStore } from "../types";
import type { CounterCache, MemoryReplayStoreOptions } from "./types";

/** The default bound of a memory store. */
const DEFAULT_MAX = 100_000;

/**
 * A replay store for **one process**: the ids are in its memory. A second
 * process, or the same one restarted, has not seen them; use
 * {@link replayStore} when an API runs on several.
 *
 * It holds at most `max` ids (100,000 by default, about 15 MB). When it is
 * full of ids that are still live, `claim` throws rather than forget one,
 * since a forgotten id lets its copy through: the caller answers 503 and the
 * client tries again later. Put a rate limit in front.
 */
export function memoryReplayStore(
  options: MemoryReplayStoreOptions = {},
): ReplayStore {
  const max = options.max ?? DEFAULT_MAX;
  if (!Number.isInteger(max) || max < 1)
    throw new RangeError(
      `max must be a whole number of ids, 1 or more, not ${String(max)}`,
    );
  /** Each id and when it may be forgotten, in the order they were claimed. */
  const seen = new Map<string, number>();
  return {
    claim(id, ttlMs) {
      // Steady time: a corrected system clock forgets nothing early.
      const now = performance.now();
      // Entries are in claim order, not expiry order, so a long TTL at the
      // front can hide expired ones behind it; the sweep below finds them
      // when the store is full.
      for (const [old, until] of seen) {
        if (until > now) break;
        seen.delete(old);
      }
      if ((seen.get(id) ?? 0) > now) return false;
      seen.delete(id);
      if (seen.size >= max) {
        for (const [old, until] of seen) if (until <= now) seen.delete(old);
        if (seen.size >= max)
          throw new Error(
            `the replay store is full: ${max} ids are still live, and forgetting one would let its copy through`,
          );
      }
      seen.set(id, now + ttlMs);
      return true;
    },
  };
}

/** The store of each cache: two over one would each refuse what the other has let through. */
const STORES = new WeakMap<CounterCache, ReplayStore>();

/**
 * A replay store shared by every process that uses the same `@bunnery/cache`
 * backend. Each id is a counter, and the claim that counts to 1 is the
 * first.
 *
 * The cache's driver must count atomically across processes, as the Redis,
 * Postgres, MySQL, MariaDB, SQLite and MongoDB drivers do. A backend that is
 * down makes `claim` reject, and the caller refuses the request: nothing is
 * let through unchecked.
 *
 * An id that the cache drops early is forgotten: a backend that evicts keys
 * when it is full, or that is cleared, lets a copy through. Use one that does
 * not evict, such as a Redis with `maxmemory-policy noeviction`.
 *
 * ```ts
 * const cache = createCache({ driver: redisDriver({ url: process.env.REDIS_URL }) });
 * const replay = replayStore(cache);
 * if (!(await replay.claim(`sig:${clientId}:${nonce}`, result.nonceTtlMs))) refuse("signature-replay");
 * ```
 *
 * @param cache What `createCache()` returned.
 */
export function replayStore(cache: CounterCache): ReplayStore {
  let store = STORES.get(cache);
  if (store === undefined) {
    const counters = cache.namespace("signatures-replay");
    store = {
      async claim(id, ttlMs) {
        return (await counters.increment(id, 1, { ttl: ttlMs })) === 1;
      },
    };
    STORES.set(cache, store);
  }
  return store;
}
