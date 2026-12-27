import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";

const url = process.env.DATABASE_URL ?? "./blog.sqlite";
const adapter = detectAdapter(url);
export const dialect = dialectFor(adapter);
export const sql = openSqlClient(adapter, { url }, "The blog database");

// How the sync reads the database and runs a statement.
export const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};
