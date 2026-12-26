import { createCache, memoryDriver } from "@bunnery/cache";

const cache = createCache<Record<string, number>>({
  driver: memoryDriver(),
  ttl: 1_000, // fresh for one second
  staleWhileRevalidate: 10_000, // then served stale for ten more
});

cache.on("refresh", ({ key }) => console.log(`  (refreshed ${key})`));
cache.on("error", ({ phase }) => console.log(`  (refresh failed: ${phase})`));

let price = 100;
let serviceUp = true;

// A slow price service: half a second for each answer.
async function loadPrice() {
  await Bun.sleep(500);
  if (!serviceUp) throw new Error("The price service is down");
  return price;
}

async function show(label: string) {
  const started = performance.now();
  const value = await cache.getOrSet("price:bun", loadPrice);
  const waited = performance.now() - started > 250 ? "waited" : "at once";
  console.log(`${label}: ${value} (${waited})`);
}

await show("First visit");
await show("Second visit");

price = 120;
await Bun.sleep(1_100); // the value is now stale
await show("Stale visit");
await Bun.sleep(700); // the background refresh lands
await show("Next visit");

serviceUp = false;
await Bun.sleep(1_100);
await show("Service down");
await Bun.sleep(700);
await show("Still down");

await cache.close();
