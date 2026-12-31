import { createCache, sqliteDriver } from "@bunnery/cache";

// One file, shared by every process on this machine that opens it.
export const cache = createCache({
  driver: sqliteDriver({ path: "cache.sqlite", maxEntries: 10_000 }),
  ttl: 3_600_000, // an hour
});
