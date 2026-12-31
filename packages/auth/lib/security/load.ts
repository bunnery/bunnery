/**
 * Lazy loading of `./security`'s optional peers (plan §3, §8): @bunnery/security
 * for the sign-in profiles' route markers, @bunnery/cache for the rate-limit
 * storage. Each is required from this package when the function that needs
 * it is called, never at import, so `./security` loads without either, and
 * an app using only `authRateLimitStorage` (no @bunnery/security, §8.4) or only
 * `authOperator` needs nothing else installed.
 */
import { createRequire } from "node:module";
import type { RouterMiddlewareHandler } from "@bunnery/common";
import { ConfigError } from "@bunnery/common/lib/errors";

/** @bunnery/security's entry with `securityProfile`. */
export const SECURITY_HTTP_ENTRY = "@bunnery/security/http";

/** @bunnery/cache's entry with `cacheThrottleStore`. */
export const CACHE_THROTTLE_ENTRY = "@bunnery/cache/throttle";

/** @bunnery/security's `securityProfile(name, options)`. */
export type SecurityProfileFactory = (name: string) => RouterMiddlewareHandler;

/** What `./security` uses of @bunnery/cache's `cacheThrottleStore()` store: its atomic counter. */
export interface CounterStore {
  /** Adds `cost` to the counter at `key`, atomically, creating it with a lifetime of `ttl` ms; answers the new total. */
  readonly increment: (
    key: string,
    cost: number,
    ttl: number,
  ) => Promise<number>;
}

/** @bunnery/cache's `cacheThrottleStore(cache, options)`. */
export type CounterStoreFactory = (
  cache: object,
  options: { namespace: string; expiryMargin?: number },
) => CounterStore;

/**
 * Requires `entry` from this package and reads its `name` export, or throws a
 * `ConfigError` naming the peer. `isExport` says what the export must be: a
 * function, which is all that can be checked before it is called.
 */
function load<T>(
  entry: string,
  name: string,
  where: string,
  peer: string,
  isExport: (value: unknown) => value is T,
): T {
  let value: T | undefined;
  try {
    value = readExport(createRequire(import.meta.url)(entry), name, isExport);
  } catch (error) {
    throw new ConfigError(
      `${where} needs ${peer}, an optional peer of @bunnery/auth: install it beside @bunnery/auth`,
      { peer, error: error instanceof Error ? error.message : String(error) },
    );
  }
  if (value === undefined) {
    throw new ConfigError(
      `${where}: ${entry} has no ${name}(); install a version of ${peer} that has it`,
      { peer },
    );
  }
  return value;
}

/** The export `name` of a loaded module, when `isExport` accepts it. */
function readExport<T>(
  loaded: unknown,
  name: string,
  isExport: (value: unknown) => value is T,
): T | undefined {
  if (typeof loaded !== "object" || loaded === null) return undefined;
  return readAccepted(
    Object.getOwnPropertyDescriptor(loaded, name)?.value,
    isExport,
  );
}

/** `value` when `isExport` accepts it, else `undefined`. */
function readAccepted<T>(
  value: unknown,
  isExport: (value: unknown) => value is T,
): T | undefined {
  return isExport(value) ? value : undefined;
}

/** Whether `value` is @bunnery/security's `securityProfile` (a function). */
function isSecurityProfileFactory(
  value: unknown,
): value is SecurityProfileFactory {
  return typeof value === "function";
}

/** Whether `value` is @bunnery/cache's `cacheThrottleStore` (a function). */
function isCounterStoreFactory(value: unknown): value is CounterStoreFactory {
  return typeof value === "function";
}

/** @bunnery/security's `securityProfile`, loaded on first use. */
export function loadSecurityProfile(where: string): SecurityProfileFactory {
  return load(
    SECURITY_HTTP_ENTRY,
    "securityProfile",
    where,
    "@bunnery/security",
    isSecurityProfileFactory,
  );
}

/** @bunnery/cache's `cacheThrottleStore`, loaded on first use. */
export function loadCounterStore(where: string): CounterStoreFactory {
  return load(
    CACHE_THROTTLE_ENTRY,
    "cacheThrottleStore",
    where,
    "@bunnery/cache",
    isCounterStoreFactory,
  );
}
