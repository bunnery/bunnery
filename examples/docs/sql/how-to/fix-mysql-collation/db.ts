import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";

const url = process.env.DATABASE_URL ?? "";
const adapter = detectAdapter(url); // "mysql" or "mariadb"
export const dialect = dialectFor(adapter);
export const sql = openSqlClient(adapter, { url }, "The shop database");
export const backend = {
  all: <T>(text: string, params: unknown[]): Promise<T[]> =>
    sql.unsafe(text, params),
  run: (text: string) => sql.unsafe(text),
};

// What the table should be: an id compared letter for letter.
export const schema: SchemaDefinition = {
  tables: [
    {
      name: "orders",
      primaryKey: ["id"],
      columns: [
        { name: "id", type: dialect.idType, suffix: "NOT NULL" },
        { name: "status", type: dialect.longTextType },
      ],
    },
  ],
  indexes: [],
};
