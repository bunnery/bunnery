import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { dialectFor } from "@bunnery/sql/dialect";

const url = process.env.DATABASE_URL ?? "";
const dialect = dialectFor("postgres");
const sql = openSqlClient("postgres", { url }, "The shop database");

// On Postgres the whole batch can travel as one parameter:
// a JSON array of rows, however many there are.
const insert = dialect.insertFromJson?.(
  "products",
  ["sku", "name", "cents"],
  ["text", "text", "integer"],
);
if (insert) {
  const rows = [
    { sku: "tea-03", name: "White tea", cents: 650 },
    { sku: "mug-02", name: "Red mug", cents: 1200 },
  ];
  await sql.unsafe(insert, [JSON.stringify(rows)]);
  console.log(`Added ${rows.length} products in one statement`);
}
await sql.close();
