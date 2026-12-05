import { createCache, sqliteDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: sqliteDriver({ path: "cache.db" }),
});

const runs = await cache.increment("runs");
console.log(`Runs so far: ${runs}`);

await cache.close();
