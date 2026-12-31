import type { CacheDriver } from "@bunnery/cache";
import { createCache } from "@bunnery/cache";

interface Schema {
  [key: `product:${number}`]: string;
}

/** The app: product pages, cached for a minute. */
export function createProducts(
  driver: CacheDriver,
  findProduct: (id: number) => Promise<string>,
) {
  const cache = createCache<Schema>({
    driver,
    ttl: 60_000,
    timeout: 100, // give up on the cache after 100 ms
    sweepInterval: 0,
  });
  const page = (id: number) =>
    cache.getOrSet(`product:${id}`, () => findProduct(id));
  return { cache, page };
}
