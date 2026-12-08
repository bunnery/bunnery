import process from "node:process";
import { openSqlClient } from "@kingsleyweb/bun-sql/connection";
import { detectAdapter, dialectFor } from "@kingsleyweb/bun-sql/dialect";
import { resolveSyncOptions, syncSqlSchema } from "@kingsleyweb/bun-sql/sync";
import { notesSchema } from "./schema";

const url = process.env.DATABASE_URL ?? "./notes.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The notes database");
const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};

// A dry run changes nothing: it only lists what a sync would do.
const changes = await syncSqlSchema(
  backend,
  dialect,
  notesSchema(dialect),
  resolveSyncOptions({ dryRun: true }),
);
await sql.close();

if (changes.length === 0) {
  console.log("The database matches the schema.");
} else {
  console.log(`The database is ${changes.length} change(s) behind:`);
  for (const change of changes) console.log(`- ${change.statement}`);
  process.exitCode = 1;
}
