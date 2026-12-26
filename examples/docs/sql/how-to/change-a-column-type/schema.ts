import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";

// `cents` was INTEGER; totals over 21 million dollars
// need BIGINT.
export function ordersSchema(
  dialect: SqlDialect,
  cents: "INTEGER" | "BIGINT",
): SchemaDefinition {
  return {
    tables: [
      {
        name: "orders",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "cents", type: cents, suffix: "NOT NULL" },
        ],
      },
    ],
    indexes: [],
  };
}
