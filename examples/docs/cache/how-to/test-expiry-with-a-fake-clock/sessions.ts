import type { CacheDriver } from "@bunnery/cache";
import { createCache } from "@bunnery/cache";

interface Schema {
  [key: `session:${string}`]: string;
}

/** The app's session cache: 30 minutes, then 5 stale. */
export function createSessionCache(
  driver: CacheDriver,
  now: () => number = Date.now,
) {
  return createCache<Schema>({
    driver,
    now,
    ttl: 30 * 60_000,
    staleWhileRevalidate: 5 * 60_000,
    sweepInterval: 0, // tests sweep by hand
  });
}
