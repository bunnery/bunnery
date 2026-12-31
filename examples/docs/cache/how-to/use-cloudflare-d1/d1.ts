import { cloudflareD1Driver, createCache } from "@bunnery/cache";

const endpoint = Bun.env.CACHE_WORKER_URL;
const apiToken = Bun.env.CACHE_PROXY_TOKEN;
if (!endpoint || !apiToken) {
  throw new Error("Set CACHE_WORKER_URL and CACHE_PROXY_TOKEN");
}

interface Schema {
  [key: `product:${number}`]: { name: string; price: number };
  [key: `views:${number}`]: number;
}

// Through the Worker: no request limit.
const cache = createCache<Schema, `shop:${string}`>({
  driver: cloudflareD1Driver({
    endpoint, // https://app-cache.<you>.workers.dev
    apiToken, // the Worker's secret
    databaseId: "CACHE_DB", // the binding's name
  }),
  ttl: 10 * 60_000,
});

await cache.set(
  "product:7",
  { name: "Teapot", price: 2400 },
  { tags: ["shop:teapots"] },
);
console.log(`Product: ${(await cache.get("product:7"))?.name}`);

// Counters are one upsert each, so twenty at once count twenty.
await Promise.all(Array.from({ length: 20 }, () => cache.increment("views:7")));
console.log(`Views: ${await cache.get("views:7")}`);

// One load for many callers, held by a lock in D1.
let loads = 0;
const load = () => {
  loads += 1;
  return Bun.sleep(200).then(() => ({ name: "Kettle", price: 3100 }));
};
await Promise.all(
  Array.from({ length: 5 }, () =>
    cache.getOrSet("product:8", load, { lock: true }),
  ),
);
console.log(`Loads for five callers: ${loads}`);

// Tags are indexed: invalidating one deletes its entries at once.
await cache.invalidateTags(["shop:teapots"]);
const after = await cache.get("product:7");
console.log(
  `After clearing teapots: ${after === undefined ? "nothing" : "still there"}`,
);

await cache.close();
