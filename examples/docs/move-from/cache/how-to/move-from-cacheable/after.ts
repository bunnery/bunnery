import { createCache, memoryDriver } from "@bunnery/cache";

async function buildPage(path: string) {
  console.log(`Building ${path}`);
  await Bun.sleep(50);
  return `<h1>${path}</h1>`;
}

interface Schema {
  [key: `page:${string}`]: string;
}

const cache = createCache<Schema>({
  driver: memoryDriver(),
  ttl: 600_000, // ten minutes
});

// Cache-aside: build on a miss, answer from memory after.
const page = (path: string) =>
  cache.getOrSet(`page:${path}`, () => buildPage(path));

console.log(await page("/products"));
console.log(await page("/products"));

// A tagged entry, cleared when its product changes.
const html = await buildPage("/products/42");
await cache.set("page:/products/42", html, {
  tags: ["product:42"],
});
await cache.invalidateTags(["product:42"]);
const after = await cache.get("page:/products/42");
console.log(`After the change: ${after ?? "gone"}`);

await cache.close();
