import process from "node:process";
import { openSqlClient, withLockRetry } from "@kingsleyweb/bun-sql/connection";
import { detectAdapter, dialectFor } from "@kingsleyweb/bun-sql/dialect";

// One setting picks the database: a file path for SQLite, or a server's URL.
const url = process.env.DATABASE_URL ?? "./app.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
console.log("Database:", adapter);
console.log("An id column is", dialect.idType);
console.log("A JSON column is", dialect.jsonType);

const sql = openSqlClient(adapter, { url }, "The app database", { max: 5 });

// Try again when the database says another writer got there first.
const [row]: { answer: number }[] = await withLockRetry(() =>
  sql.unsafe("SELECT 1 + 1 AS answer"),
);
console.log("1 + 1 =", row?.answer);
await sql.close();
