import { expect, test } from "bun:test";
import { CacheDriverError, createCache, memoryDriver } from "@bunnery/cache";
import { faulty } from "@bunnery/cache/testing";
import { createProducts } from "./products";

// The database: it counts the queries it answers.
const db = { queries: 0 };
async function findProduct(id: number) {
  db.queries += 1;
  return `Product ${id}`;
}

test("pages still load when the cache is down", async () => {
  db.queries = 0;
  const driver = faulty(memoryDriver(), { down: true });
  const { cache, page } = createProducts(driver, findProduct);
  const failures: string[] = [];
  cache.on("error", ({ phase }) => failures.push(phase));

  expect(await page(1)).toBe("Product 1");
  expect(await page(1)).toBe("Product 1");
  expect(db.queries).toBe(2); // nothing could be cached
  expect(failures).toContain("driver"); // and it was reported
  await cache.close();
});

test("a hanging cache costs at most the timeout", async () => {
  const driver = faulty(memoryDriver(), { hangMs: 5_000 });
  const { cache, page } = createProducts(driver, findProduct);

  const started = performance.now();
  expect(await page(2)).toBe("Product 2");
  // A read and a write, 100 ms each: not 5 seconds.
  expect(performance.now() - started).toBeLessThan(1_000);
  await cache.close();
});

test("a cache that comes back is used again", async () => {
  db.queries = 0;
  const driver = faulty(memoryDriver(), { failOn: ["get"] });
  const { cache, page } = createProducts(driver, findProduct);

  await page(3); // the read fails; the load is still stored
  driver.setFaults({}); // the outage ends
  await page(3);
  await page(3);
  expect(db.queries).toBe(1);
  await cache.close();
});

test("strict mode throws instead", async () => {
  const driver = faulty(memoryDriver(), { down: true });
  const strict = createCache({ driver, strict: true });
  await expect(strict.has("product:4")).rejects.toThrow(CacheDriverError);
  await strict.close();
});
