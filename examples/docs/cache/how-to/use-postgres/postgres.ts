import { createCache, postgresDriver } from "@bunnery/cache";

const url = Bun.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to your Postgres server");

// What each of your servers does: the same database, and a copy
// of what it read in its own memory.
function openCache() {
  return createCache<Record<string, string>>({
    driver: postgresDriver({
      url,
      schema: "cache", // the cache's tables, apart from your app's
      unlogged: true, // faster writes; emptied after a crash
    }),
    l1: true, // a copy in memory, kept in step by LISTEN/NOTIFY
    ttl: 60_000,
  });
}

const serverA = openCache();
const serverB = openCache();

await serverA.set("price:tea", "2.50");
console.log(`Server B reads: ${await serverB.get("price:tea")}`);

// Server A changes it. Postgres tells server B to drop its copy.
await serverA.set("price:tea", "2.75");
await Bun.sleep(200);
console.log(`After the change, B reads: ${await serverB.get("price:tea")}`);

await serverA.delete("price:tea");
await Promise.all([serverA.close(), serverB.close()]);
