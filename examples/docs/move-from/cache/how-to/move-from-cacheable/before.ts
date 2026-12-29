import { Cacheable } from "cacheable";

async function buildPage(path: string) {
  console.log(`Building ${path}`);
  await Bun.sleep(50);
  return `<h1>${path}</h1>`;
}

const cache = new Cacheable({ tags: true });
const tenMinutes = { ttl: "10m" };

// Cache-aside: build on a miss, answer from memory after.
const page = (path: string) =>
  cache.getOrSet(`page:${path}`, () => buildPage(path), tenMinutes);

console.log(await page("/products"));
console.log(await page("/products"));

// A tagged entry, cleared when its product changes.
const html = await buildPage("/products/42");
await cache.set("page:/products/42", html, {
  ttl: "10m",
  tags: ["product:42"],
});
await cache.tags.invalidateTag("product:42");
const after = await cache.get<string>("page:/products/42");
console.log(`After the change: ${after ?? "gone"}`);

await cache.disconnect();
