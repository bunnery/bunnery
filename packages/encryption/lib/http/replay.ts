/** Where the ids of the requests already seen are kept. */

/** Remembers each request's id; see {@link memoryReplayStore} and {@link replayStore}. */
export interface ReplayStore {
  /**
   * Keeps `id` for `ttlMs` milliseconds. Answers `true` when it was not
   * there, and `false` when it was. It must be one atomic step: of two calls
   * with the same id at the same moment, in any process, one gets `true`.
   */
  readonly claim: (id: string, ttlMs: number) => boolean | Promise<boolean>;
}

/**
 * The part of a `@bunnery/cache` `Cache` that {@link replayStore} uses: a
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

/**
 * A replay store for **one process**: the ids are in its memory. A second
 * process, or the same one restarted, has not seen them.
 *
 * An id takes about 150 bytes, for up to three times `windowMs`, and there is
 * no limit to how many are kept: anyone who has the public key can add them.
 * Put a rate limit in front.
 */
export function memoryReplayStore(): ReplayStore {
  /** Each id and when it may be forgotten, the oldest first. */
  const seen = new Map<string, number>();
  return {
    claim(id, ttlMs) {
      // Steady time: a corrected system clock forgets nothing early.
      const now = performance.now();
      for (const [old, until] of seen) {
        if (until > now) break;
        seen.delete(old);
      }
      if ((seen.get(id) ?? 0) > now) return false;
      // Deleted first, so that an id seen again moves to the end.
      seen.delete(id);
      seen.set(id, now + ttlMs);
      return true;
    },
  };
}

/** The store of each cache: two over one would each refuse what the other has let through. */
const STORES = new WeakMap<CounterCache, ReplayStore>();

/**
 * A replay store shared by every process that uses the same `@bunnery/cache`
 * backend. Each id is a counter, and the request that counts to 1 is the
 * first.
 *
 * The cache's driver must count atomically across processes, as the Redis,
 * Postgres, MySQL, MariaDB, SQLite and MongoDB drivers do. One that cannot
 * count makes every request fail, as does a backend that is down: an
 * encrypted request is never let through unchecked.
 *
 * An id that the cache drops early is forgotten: a backend that evicts keys
 * when it is full, or that is cleared, lets a copy through. Use one that does
 * not evict, such as a Redis with `maxmemory-policy noeviction`.
 *
 * The same cache gives the same store, so a request may pass it twice. A view
 * of the cache, `cache.namespace(name)`, counts as another cache on each call:
 * keep one.
 *
 * ```ts
 * const cache = createCache({ driver: redisDriver({ url: process.env.REDIS_URL }) });
 * app.use("/api", encryptedRoute(decryptor, { replay: { store: replayStore(cache) } }));
 * ```
 *
 * @param cache What `createCache()` returned.
 */
export function replayStore(cache: CounterCache): ReplayStore {
  let store = STORES.get(cache);
  if (store === undefined) {
    const counters = cache.namespace("encryption-replay");
    store = {
      async claim(id, ttlMs) {
        return (await counters.increment(id, 1, { ttl: ttlMs })) === 1;
      },
    };
    STORES.set(cache, store);
  }
  return store;
}
