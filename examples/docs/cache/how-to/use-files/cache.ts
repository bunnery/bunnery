import { createCache, fileDriver } from "@bunnery/cache";

interface Schema {
  [key: `report:${string}`]: string;
}

// One folder, one file per entry, shared by every process
// on this machine that opens it.
export const cache = createCache<Schema>({
  driver: fileDriver({ root: "cache-files", maxEntries: 10_000 }),
  ttl: 3_600_000, // an hour
});
