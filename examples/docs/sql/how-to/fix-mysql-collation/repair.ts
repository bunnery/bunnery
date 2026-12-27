import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { backend, dialect, schema, sql } from "./db";

// This rewrites the table and locks it while it runs:
// do it when the app is quiet.
const changes = await syncSqlSchema(
  backend,
  dialect,
  schema,
  resolveSyncOptions({ alterColumns: true }),
);
for (const change of changes) {
  console.log(`${change.kind} ${change.target}: ${change.applied}`);
}

const found: { id: string }[] = await sql.unsafe(
  "SELECT id FROM orders WHERE id = ?",
  ["ord-1"],
);
console.log(`Asked for ord-1, found: ${found.length} rows`);
await sql.close();
