import { createCache, memoryDriver } from "@bunnery/cache";

async function loadPage(path: string) {
  console.log(`Building ${path}`);
  await Bun.sleep(100);
  return `<h1>${path}</h1>`;
}

const cache = createCache<Record<string, string>>({
  driver: memoryDriver({
    maxEntries: 2,
    maxBytes: 1 << 20, // counted for you, after encoding
  }),
  ttl: 60_000,
});
const pages = cache.wrap(loadPage, { key: (path) => `page:${path}` });

for (const path of ["/", "/", "/about", "/blog", "/"]) {
  console.log(await pages(path));
}

await cache.close();
