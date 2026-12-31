import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { createSchema } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { accountsSchema } from "./schema";

const url = "./accounts.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The accounts database");
const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};

const schema = accountsSchema(dialect);
const quoted = { quoteIdentifiers: true };
for (const statement of createSchema(schema, dialect, quoted)) {
  await sql.unsafe(statement);
}

// Your own statements quote the same names with dialect.quote.
const q = dialect.quote;
const columns = ["id", "user", "key", "emailVerified"];
const save = dialect.upsert(
  "accounts",
  columns.map(q),
  [q("id")],
  [q("emailVerified")],
);
await sql.unsafe(save, ["a1", "ada", "k-1", 1]);

const rows: Record<string, string | number>[] = await sql.unsafe(
  `SELECT ${columns.map(q).join(", ")} FROM accounts`,
);
console.log(rows[0]);

// The sync needs the same option, or it reads other names.
const changes = await syncSqlSchema(
  backend,
  dialect,
  schema,
  resolveSyncOptions(quoted),
);
console.log(`Sync: ${changes.length} changes`);
await sql.close();
