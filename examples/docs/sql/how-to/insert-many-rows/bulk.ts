import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";

const url = "./shop.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The shop database");

await sql.unsafe(`CREATE TABLE IF NOT EXISTS products (
  sku ${dialect.idType} NOT NULL PRIMARY KEY,
  name ${dialect.longTextType} NOT NULL,
  cents INTEGER NOT NULL
)`);

// A file of products, as rows.
const products: [string, string, number][] = [
  ["tea-01", "Green tea", 450],
  ["tea-02", "Black tea", 400],
  ["mug-01", "Blue mug", 1200],
];

// One statement for every row; rows already there are skipped.
const columns = ["sku", "name", "cents"];
const insert = dialect.insertIgnoreMany("products", columns, products.length);
await sql.unsafe(insert, products.flat());

const counts: { n: number }[] = await sql.unsafe(
  "SELECT COUNT(*) AS n FROM products",
);
console.log(`Products: ${counts[0]?.n}`);
await sql.close();
