import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { createSchema } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { usersSchema } from "./schema";

const url = ":memory:";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The users database");
const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};

// Version 1, with one user in it.
for (const statement of createSchema(usersSchema(dialect, 1), dialect)) {
  await sql.unsafe(statement);
}
await sql.unsafe("INSERT INTO users (id, name) VALUES ('u1', 'Ada')");

// Deploy version 2 by syncing.
const changes = await syncSqlSchema(
  backend,
  dialect,
  usersSchema(dialect, 2),
  resolveSyncOptions({}),
);
for (const change of changes) {
  console.log(`${change.kind} ${change.target}`);
}

const rows: object[] = await sql.unsafe("SELECT * FROM users");
console.log(JSON.stringify(rows[0]));
await sql.close();
