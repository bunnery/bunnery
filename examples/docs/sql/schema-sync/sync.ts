import process from "node:process";
import { openSqlClient } from "@kingsleyweb/bun-sql/connection";
import { detectAdapter, dialectFor } from "@kingsleyweb/bun-sql/dialect";
import { resolveSyncOptions, syncSqlSchema } from "@kingsleyweb/bun-sql/sync";
import { notesSchema } from "./schema";

const url = "./notes.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The notes database");

// How the sync reads the database and runs a statement.
const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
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
