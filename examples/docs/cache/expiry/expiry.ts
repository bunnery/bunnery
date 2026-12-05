import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: memoryDriver(),
  ttl: 1_000, // the default: one second
});

await cache.set("headline", "uses the default");
await cache.set("prices", "kept for an hour", {
  ttl: 60 * 60 * 1_000,
});
await cache.set("logo", "never expires", { ttl: null });

console.log("Waiting two seconds...");
await Bun.sleep(2_000);

for (const key of ["headline", "prices", "logo"]) {
  console.log(`${key}:`, await cache.get(key));
}

await cache.close();
