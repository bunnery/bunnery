import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";

const url = process.env.DATABASE_URL ?? ":memory:";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The shop database");

await sql.unsafe(`CREATE TABLE IF NOT EXISTS orders (
  id ${dialect.idType} NOT NULL PRIMARY KEY,
  items ${dialect.jsonType}
)`);
const insert = `INSERT INTO orders (id, items) VALUES (
  ${dialect.placeholder(1)}, ${dialect.placeholder(2)})`;

// Committed: the function returned.
await dialect.transaction(sql, async (tx) => {
  await tx.unsafe(insert, ["o1", dialect.jsonIn(["bread"])]);
});

// Rolled back: the function threw after its insert.
try {
  await dialect.transaction(sql, async (tx) => {
    await tx.unsafe(insert, ["o2", dialect.jsonIn(["milk"])]);
    throw new Error("the card was declined");
  });
} catch (error) {
  if (!(error instanceof Error)) throw error;
  console.log(`o2: ${error.message}`);
}

// The same id again: each database words the refusal its own way.
try {
  await sql.unsafe(insert, ["o1", dialect.jsonIn([])]);
} catch (error) {
  console.log(`o1 again: unique? ${dialect.isUniqueViolation(error)}`);
}

// items comes back as JSON text, or parsed on Postgres.
const rows: { id: string; items: string | string[] }[] = await sql.unsafe(
  "SELECT id, items FROM orders",
);
for (const row of rows) {
  const items = dialect.jsonOut<string[]>(row.items, []);
  console.log(`${row.id}: ${JSON.stringify(items)}`);
}
await sql.close();
