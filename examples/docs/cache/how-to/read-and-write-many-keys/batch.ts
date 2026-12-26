import { createCache, sqliteDriver } from "@bunnery/cache";

interface Product {
  id: number;
  name: string;
}

// The database: answers many ids in one query, and counts queries.
const names = ["Tea", "Coffee", "Juice", "Milk", "Water"];
let queries = 0;
async function findProducts(ids: number[]) {
  queries += 1;
  await Bun.sleep(20);
  return ids.map((id) => ({ id, name: names[id - 1] ?? "?" }));
}

const cache = createCache<Record<string, Product>>({
  driver: sqliteDriver({ path: "cache.sqlite" }),
  ttl: 60_000,
});
await cache.clear(); // start empty each run

// The products a page shows, by id.
async function productsFor(ids: number[]) {
  const keys = ids.map((id) => `product:${id}`);
  const cached = await cache.getMany(keys); // one read
  const missing = ids.filter((_, at) => cached[at] === undefined);
  if (missing.length > 0) {
    const found = await findProducts(missing); // one query
    const stored = await cache.setMany(
      found.map((product) => [`product:${product.id}`, product]),
    ); // one write
    console.log(`  ${missing.length} missing, ${stored} stored`);
    for (const product of found) {
      cached[ids.indexOf(product.id)] = product;
    }
  }
  return cached.map((product) => product?.name).join(", ");
}

await cache.set("product:1", { id: 1, name: "Tea" });
console.log(`First page: ${await productsFor([1, 2, 3, 4, 5])}`);
console.log(`Again: ${await productsFor([1, 2, 3, 4, 5])}`);
console.log(`Database queries: ${queries}`);

// Several keys go at once too.
const deleted = await cache.deleteMany(["product:2", "product:3"]);
console.log(`Deleted: ${deleted}`);
console.log(`After that: ${await productsFor([1, 2, 3])}`);

await cache.close();
