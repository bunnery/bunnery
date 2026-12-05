import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache<Record<string, string>>({
  driver: memoryDriver(),
  ttl: 1_000, // fresh for one second
  staleWhileRevalidate: 60_000, // then usable for a minute
});

let version = 0;
async function loadPrices() {
  version++;
  console.log(`  (loading prices, version ${version})`);
  await Bun.sleep(300);
  return `prices, version ${version}`;
}

const prices = () => cache.getOrSet("prices", loadPrices);

console.log("1:", await prices());

await Bun.sleep(1_500); // now older than one second
console.log("2:", await prices());

await Bun.sleep(500); // the new version has loaded
console.log("3:", await prices());

await cache.close();
