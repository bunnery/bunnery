/**
 * `authRateLimitStorage` (plan §8.4): better-auth's own rate limiter counted
 * on @bunnery/cache, for an app without @bunnery/security, so its counts are shared by
 * every process and instance on the cache's backend instead of one process's
 * memory.
 */
import { ConfigError } from "@bunnery/common/lib/errors";
import { loadCounterStore } from "./load";

/** The namespace of the cache the counters live under by default. */
export const DEFAULT_RATE_LIMIT_NAMESPACE = "bun-auth-rate-limit";

/** Options for {@link authRateLimitStorage}. */
export interface AuthRateLimitStorageOptions {
  /**
   * The namespace of the cache the counters live under
   * (`cache.namespace(namespace)`), so they never mix with the cache's own
   * entries. Every process sharing a limit uses the same one. Default
   * {@link DEFAULT_RATE_LIMIT_NAMESPACE}.
   */
  readonly namespace?: string;
  /**
   * Milliseconds added to every counter's lifetime, for a backend that
   * expires keys by its own clock (@bunnery/cache's `cacheThrottleStore`
   * `expiryMargin`). Default `1000`.
   */
  readonly expiryMargin?: number;
}

/** better-auth's `rateLimit.customStorage`: one atomic step per request. */
export interface AuthRateLimitStorage {
  /**
   * Counts one request against `key` in the current window of `rule.window`
   * seconds and answers whether it is allowed (`retryAfter` the seconds
   * until the window ends, when not).
   */
  readonly consume: (
    key: string,
    rule: {
      /** The window, in seconds. */
      readonly window: number;
      /** The most requests allowed in a window. */
      readonly max: number;
    },
  ) => Promise<{ allowed: boolean; retryAfter: number | null }>;
}

/**
 * better-auth's `rateLimit.customStorage` on a @bunnery/cache `Cache`: each
 * request is one atomic increment of a counter per key and window, so the
 * count holds across every process on the cache's backend (Redis, Postgres,
 * MySQL, MariaDB, SQLite, MongoDB, …). Windows are fixed and aligned to the
 * clock (a request at 12:00:07 in a 10-second window counts in
 * 12:00:00–12:00:10), where better-auth's memory store starts a window at a
 * key's first request; the processes sharing a backend need synchronised
 * clocks (NTP). A refused request is counted too. A failed increment throws,
 * and better-auth answers the request with its error.
 *
 * Throws a `ConfigError` for a cache whose driver cannot count atomically
 * (@bunnery/cache's `cacheThrottleStore` refuses it), or when
 * `@bunnery/cache` is not installed.
 *
 * With @bunnery/security installed, @bunnery/security owns rate limits:
 * turn better-auth's off (`rateLimit: { enabled: false }`) instead.
 *
 * ```ts
 * betterAuth({ rateLimit: { enabled: true, customStorage: authRateLimitStorage(cache) } });
 * ```
 */
export function authRateLimitStorage(
  cache: object,
  options: AuthRateLimitStorageOptions = {},
): AuthRateLimitStorage {
  const where = "authRateLimitStorage()";
  if (
    typeof cache !== "object" ||
    cache === null ||
    !("increment" in cache) ||
    typeof cache.increment !== "function" ||
    !("namespace" in cache) ||
    typeof cache.namespace !== "function"
  ) {
    throw new ConfigError(
      `${where}: cache must be a @bunnery/cache Cache (createCache({...}))`,
      { received: cache === null ? "null" : typeof cache },
    );
  }
  const namespace = options.namespace ?? DEFAULT_RATE_LIMIT_NAMESPACE;
  if (typeof namespace !== "string" || namespace === "") {
    throw new ConfigError(`${where}: namespace must be a non-empty string`, {
      namespace,
    });
  }
  const store = loadCounterStore(where)(cache, {
    namespace,
    ...(options.expiryMargin === undefined
      ? {}
      : { expiryMargin: options.expiryMargin }),
  });
  return {
    async consume(key, rule) {
      const windowMs = rule.window * 1000;
      if (!(windowMs > 0) || !Number.isFinite(windowMs)) {
        throw new RangeError(
          `${where}: a rule's window must be a positive number of seconds; got ${String(rule.window)}`,
        );
      }
      const now = Date.now();
      const index = Math.floor(now / windowMs);
      const count = await store.increment(
        `${key}|${windowMs}|${index}`,
        1,
        windowMs,
      );
      if (count <= rule.max) return { allowed: true, retryAfter: null };
      const left = (index + 1) * windowMs - now;
      return {
        allowed: false,
        retryAfter: Math.max(1, Math.ceil(left / 1000)),
      };
    },
  };
}
