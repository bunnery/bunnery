import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache<Record<string, string>>({
  driver: memoryDriver(),
  ttl: 1_000, // fresh for one second
  staleIfError: 24 * 60 * 60 * 1_000, // a day, if it fails
});

let serviceIsUp = true;
async function fetchRate() {
  await Bun.sleep(100); // a call over the network
  if (!serviceIsUp) throw new Error("The service is down");
  return "1 USD = 1,500 NGN";
}

const rate = () => cache.getOrSet("usd-ngn", fetchRate);

console.log("Service up:  ", await rate());

serviceIsUp = false;
await Bun.sleep(1_500); // the value is no longer fresh
console.log("Service down:", await rate());

await cache.delete("usd-ngn"); // nothing to fall back on
await rate().catch((error: Error) => {
  console.log("Nothing kept:", error.message);
});

await cache.close();
