import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { dialectFor } from "@bunnery/sql/dialect";
import { createSchema, qualifiedTable } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { billingSchema } from "./schema";

const url = process.env.DATABASE_URL ?? "";
const dialect = dialectFor("postgres");
const sql = openSqlClient("postgres", { url }, "The billing database");
const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};

const schema = billingSchema(dialect);
for (const statement of createSchema(schema, dialect)) {
  await sql.unsafe(statement);
}
// The sync reads and changes tables in "billing" alone.
await syncSqlSchema(backend, dialect, schema, resolveSyncOptions({}));

// Your own statements name the table the same way.
const invoices = qualifiedTable(dialect, schema.schema, "invoices");
const columns = ["id", "customer", "cents"];
const save = dialect.upsert(invoices, columns, ["id"], ["cents"]);
await sql.unsafe(save, ["i1", "ada", 4200]);

const rows: { customer: string; cents: string }[] = await sql.unsafe(
  `SELECT customer, cents FROM ${invoices}`,
);
for (const row of rows) console.log(`${row.customer}: ${row.cents}`);
await sql.close();
