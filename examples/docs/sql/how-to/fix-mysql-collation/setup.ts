import { dialect, sql } from "./db";

// Made by hand, in a collation that ignores case.
await sql.unsafe(`CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(191) CHARACTER SET utf8mb4
    COLLATE utf8mb4_general_ci NOT NULL,
  status ${dialect.longTextType},
  PRIMARY KEY (id))`);
await sql.unsafe(`INSERT INTO orders (id, status)
  VALUES ('ORD-1', 'paid')`);

const found: { id: string }[] = await sql.unsafe(
  "SELECT id FROM orders WHERE id = ?",
  ["ord-1"],
);
console.log(`Asked for ord-1, found: ${found[0]?.id}`);
await sql.close();
