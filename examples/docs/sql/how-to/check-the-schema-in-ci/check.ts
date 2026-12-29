import type { SyncBackend } from "@bunnery/sql/sync";
import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { notesSchema } from "./schema";

const url = process.env.DATABASE_URL ?? "./notes.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The notes database");
const backend: SyncBackend = {
  all: <TRow>(text: string, params: string[]) =>
    sql.unsafe<TRow[]>(text, params),
  run: async (text: string) => {
    await sql.unsafe(text);
  },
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
