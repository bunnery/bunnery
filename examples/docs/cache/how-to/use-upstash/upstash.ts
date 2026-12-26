import { createCache, redisDriver } from "@bunnery/cache";

const url = Bun.env.UPSTASH_REDIS_URL;
if (!url) throw new Error("Set UPSTASH_REDIS_URL to your database's URL");

const cache = createCache<Record<string, string>>({
  driver: redisDriver({
    url, // the database's rediss:// address, from the Upstash console
    keyLocking: true, // lock one namespace per script, not the database
  }),
  namespace: "shop",
  // Hot keys from memory: no round trip, and no command billed.
  l1: { maxEntries: 1_000, ttl: 5_000 },
  ttl: 60_000,
});

let loads = 0;
async function price(item: string) {
  return await cache.getOrSet(`price:${item}`, async () => {
    loads += 1;
    return "2.50";
  });
}

for (let read = 0; read < 100; read += 1) await price("tea");
console.log(`100 reads, ${loads} load`);
const memory = cache.stats().l1?.hits ?? 0;
console.log(`From memory, with no command billed: ${memory}`);

await cache.delete("price:tea");
await cache.close();
