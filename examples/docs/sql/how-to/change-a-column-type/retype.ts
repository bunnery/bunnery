import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { createSchema } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { ordersSchema } from "./schema";

const url = process.env.DATABASE_URL ?? "";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The shop database");
const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};

// The table as it was first made.
const before = ordersSchema(dialect, "INTEGER");
for (const statement of createSchema(before, dialect)) {
  await sql.unsafe(statement);
}

// --apply retypes the column; without it, a plan only.
const alterColumns = process.argv.includes("--apply");
const changes = await syncSqlSchema(
  backend,
  dialect,
  ordersSchema(dialect, "BIGINT"),
  resolveSyncOptions({ alterColumns }),
);
for (const change of changes) {
  const state = change.applied ? "done" : "not applied";
  const lock = change.blocking ? ", blocks the table" : "";
  console.log(`${change.kind} ${change.target}: ${state}${lock}`);
}
if (changes.length === 0) console.log("Nothing to change.");
await sql.close();
