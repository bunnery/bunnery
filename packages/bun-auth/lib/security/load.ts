/**
 * Lazy loading of `./security`'s optional peers (plan §3, §8): bun-security
 * for the sign-in profiles' route markers, bun-cache for the rate-limit
 * storage. Each is required from this package when the function that needs
 * it is called, never at import, so `./security` loads without either, and
 * an app using only `authRateLimitStorage` (no bun-security, §8.4) or only
 * `authOperator` needs nothing else installed.
 */
import { createRequire } from "node:module";
import type { RouterMiddlewareHandler } from "@kingsleyweb/bun-common";
import { ConfigError } from "@kingsleyweb/bun-common/lib/errors";

/** bun-security's entry with `securityProfile`. */
export const SECURITY_HTTP_ENTRY = "@kingsleyweb/bun-security/http";

/** bun-cache's entry with `cacheThrottleStore`. */
export const CACHE_THROTTLE_ENTRY = "@kingsleyweb/bun-cache/throttle";

/** bun-security's `securityProfile(name, options)`. */
export type SecurityProfileFactory = (name: string) => RouterMiddlewareHandler;

/** What `./security` uses of bun-cache's `cacheThrottleStore()` store: its atomic counter. */
export interface CounterStore {
  /** Adds `cost` to the counter at `key`, atomically, creating it with a lifetime of `ttl` ms; answers the new total. */
  readonly increment: (
    key: string,
    cost: number,
    ttl: number,
  ) => Promise<number>;
}

/** bun-cache's `cacheThrottleStore(cache, options)`. */
export type CounterStoreFactory = (
  cache: object,
  options: { namespace: string; expiryMargin?: number },
) => CounterStore;

/** Requires `entry` from this package and reads its `name` export, or throws a `ConfigError` naming the peer. */
function load<T>(entry: string, name: string, where: string, peer: string): T {
  let loaded: Record<string, unknown>;
  try {
    loaded = createRequire(import.meta.url)(entry) as Record<string, unknown>;
  } catch (error) {
    throw new ConfigError(
      `${where} needs ${peer}, an optional peer of @kingsleyweb/bun-auth: install it beside bun-auth`,
      { peer, error: error instanceof Error ? error.message : String(error) },
    );
  }
  const value = loaded[name];
  if (typeof value !== "function") {
    throw new ConfigError(
      `${where}: ${entry} has no ${name}(); install a version of ${peer} that has it`,
      { peer },
    );
  }
  return value as T;
}

/** bun-security's `securityProfile`, loaded on first use. */
export function loadSecurityProfile(where: string): SecurityProfileFactory {
  return load(
    SECURITY_HTTP_ENTRY,
    "securityProfile",
    where,
    "@kingsleyweb/bun-security",
  );
}

/** bun-cache's `cacheThrottleStore`, loaded on first use. */
export function loadCounterStore(where: string): CounterStoreFactory {
  return load(
    CACHE_THROTTLE_ENTRY,
    "cacheThrottleStore",
    where,
    "@kingsleyweb/bun-cache",
  );
}
