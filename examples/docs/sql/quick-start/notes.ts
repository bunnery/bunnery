import { openSqlClient } from "@kingsleyweb/bun-sql/connection";
import { detectAdapter, dialectFor } from "@kingsleyweb/bun-sql/dialect";
import { createSchema } from "@kingsleyweb/bun-sql/schema";
import { notesSchema } from "./schema";

const url = "./notes.sqlite";
const adapter = detectAdapter(url); // "sqlite"
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The notes database");

// Create the tables. Each statement is safe to run again.
for (const statement of createSchema(notesSchema(dialect), dialect)) {
  await sql.unsafe(statement);
}

// Insert a note, or update it when its id is already there.
const save = dialect.upsert(
  "notes",
  ["id", "title", "updated_at"],
  ["id"],
  ["title", "updated_at"],
);
await sql.unsafe(save, ["n1", "Buy bread", Date.now()]);
await sql.unsafe(save, ["n1", "Buy bread and milk", Date.now()]);
await sql.unsafe(save, ["n2", "Call the bank", Date.now()]);

const rows: { id: string; title: string }[] = await sql.unsafe(
  "SELECT id, title FROM notes ORDER BY id",
);
for (const row of rows) console.log(row.id, row.title);
await sql.close();
