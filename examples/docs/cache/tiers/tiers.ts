import { createCache, sqliteDriver } from "@kingsleyweb/bun-cache";

// Two caches on one file: two copies of your app.
function openCache() {
  return createCache<Record<string, string>>({
    driver: sqliteDriver({ path: "cache.db" }), // shared
    l1: true, // plus a copy in this program's memory
    ttl: 60_000,
  });
}
const first = openCache();
const second = openCache();

let tier = "";
second.on("hit", (event) => {
  tier = event.tier;
});
async function read() {
  const menu = await second.get("menu");
  console.log(`${menu} (from ${tier})`);
}

await first.set("menu", "rice and beans");
await read();
await read();

await first.set("menu", "yam and eggs");
await Bun.sleep(500); // the news reaches the second copy
await read();
await read();

await first.close();
await second.close();
