import { createCache, memoryDriver } from "@bunnery/cache";

// At most three entries and 1 MiB, whichever comes first.
const cache = createCache<Record<string, string>>({
  driver: memoryDriver({ maxEntries: 3, maxBytes: 1 << 20 }),
});

cache.on("evict", ({ key }) => console.log(`Evicted ${key}`));

await cache.set("page:home", "<h1>Home</h1>");
await cache.set("page:about", "<h1>About</h1>");
await cache.set("page:blog", "<h1>Blog</h1>");

// Someone reads the home page, so it is now the most
// recently used.
await cache.get("page:home");

// A fourth entry: the least recently used one goes.
await cache.set("page:shop", "<h1>Shop</h1>");

for (const page of ["home", "about", "blog", "shop"]) {
  const kept = (await cache.has(`page:${page}`)) ? "kept" : "gone";
  console.log(`page:${page}: ${kept}`);
}
console.log(`Evictions: ${cache.stats().evictions}`);

await cache.close();
