import { createSchema } from "@bunnery/sql/schema";
import {
  readColumns,
  resolveSyncOptions,
  syncSqlSchema,
} from "@bunnery/sql/sync";
import { backend, dialect, sql } from "./db";
import { blogSchema } from "./schema";

const schema = blogSchema(dialect);
const names = schema.tables.map((table) => table.name);

// Tables that are there already: their new indexes are left
// to the sync, which builds them without stalling writes.
const found = await readColumns(backend, dialect, names);
const existing = new Set(found.keys());

// Create what is missing. Each statement is safe to repeat.
for (const statement of createSchema(schema, dialect, {
  existing,
})) {
  try {
    await sql.unsafe(statement);
  } catch (error) {
    // MySQL has no CREATE INDEX IF NOT EXISTS.
    if (!dialect.isDuplicateIndex(error)) throw error;
  }
}

// Bring existing tables in step. By default the sync never
// rewrites a table: a changed type is listed, not made.
const changes = await syncSqlSchema(
  backend,
  dialect,
  schema,
  resolveSyncOptions({}),
);
for (const change of changes) {
  const what = `${change.kind} ${change.target}`;
  if (change.applied) console.log(`Schema: ${what}`);
  else console.log(`Schema: left for a quiet time: ${what}`);
}

console.log("Ready");
await sql.close();
