import { Database } from "bun:sqlite";
import { createCache, redisDriver } from "@kingsleyweb/bun-cache";

interface Product {
  name: string;
  price: number;
}

// Your database. SQLite here, so you need only one server.
const db = new Database("shop.db");
db.run(`CREATE TABLE IF NOT EXISTS products
  (name TEXT PRIMARY KEY, price INTEGER)`);
db.run(`INSERT OR IGNORE INTO products
  VALUES ('Bread', 1200), ('Milk', 900), ('Rice', 5000)`);

const cheaperThan = db.query(
  "SELECT * FROM products WHERE price <= ? ORDER BY price",
);
const setPrice = db.query(`UPDATE products
  SET price = ? WHERE name = ?`);

type Lists = Record<string, Product[]>;

export const cache = createCache<Lists>({
  driver: redisDriver({ url: Bun.env.REDIS_URL }),
  namespace: "shop",
  ttl: 5 * 60 * 1_000, // five minutes
});

export async function productsUnder(maxPrice: number) {
  const products = await cache.getOrSet(
    `products:under:${maxPrice}`,
    () => {
      console.log("  (querying the database)");
      return cheaperThan.all(maxPrice) as Product[];
    },
    { tags: ["products"] },
  );
  return products ?? [];
}

export async function reprice(name: string, price: number) {
  setPrice.run(price, name);
  await cache.invalidateTags(["products"]);
}
