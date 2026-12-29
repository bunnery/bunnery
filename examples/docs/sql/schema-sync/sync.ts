import type { SyncBackend } from "@bunnery/sql/sync";
import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { notesSchema } from "./schema";

const url = "./notes.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The notes database");

// How the sync reads the database and runs a statement.
const backend: SyncBackend = {
  all: <TRow>(text: string, params: string[]) =>
    sql.unsafe<TRow[]>(text, params),
  run: async (text: string) => {
    await sql.unsafe(text);
  },
};

// Plan only with --dry-run; otherwise apply.
const dryRun = process.argv.includes("--dry-run");
const changes = await syncSqlSchema(
  backend,
  dialect,
  notesSchema(dialect),
  resolveSyncOptions({ dryRun }),
);

if (changes.length === 0) console.log("Nothing to change.");
for (const change of changes) {
  const state = change.applied ? "done" : "planned";
  const note = change.blocking ? " (blocks writes while it runs)" : "";
  console.log(`${state}: ${change.kind} ${change.target}${note}`);
  console.log(`  ${change.statement}`);
}
await sql.close();
