import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { backend, dialect, sql } from "./db";
import { usersSchema } from "./schema";

const duplicates = `SELECT email, COUNT(*) AS n FROM users
  GROUP BY email HAVING COUNT(*) > 1`;

try {
  const changes = await syncSqlSchema(
    backend,
    dialect,
    usersSchema(dialect),
    resolveSyncOptions({}),
  );
  if (changes.length === 0) console.log("Nothing to change.");
  for (const change of changes) {
    console.log(`done: ${change.kind} ${change.target}`);
  }
} catch (error) {
  // The index cannot be built while two rows share a value.
  if (!(error instanceof Error)) throw error;
  console.log(`The sync stopped: ${error.message}`);
  const rows: { email: string; n: number }[] = await sql.unsafe(duplicates);
  for (const row of rows) {
    console.log(`  ${row.email} is in ${row.n} rows`);
  }
}
await sql.close();
