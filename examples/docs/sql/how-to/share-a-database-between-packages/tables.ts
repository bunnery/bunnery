import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";

const path = process.env.APP_DB ?? "./app.db";
const sql = openSqlClient("sqlite", { url: path }, "App");

const rows: { name: string }[] = await sql.unsafe(
  `SELECT name FROM sqlite_master
   WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
);
// Count the tables under each package's prefix.
const counts = new Map<string, number>();
for (const { name } of rows) {
  const prefix = /^bun_[a-z]+_/.exec(name)?.[0] ?? name;
  counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
}
for (const [prefix, n] of [...counts].sort()) {
  console.log(`${prefix}: ${n} tables`);
}
await sql.close();
