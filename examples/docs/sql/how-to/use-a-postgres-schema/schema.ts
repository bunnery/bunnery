import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";

// Every table and index goes in the "billing" schema.
export function billingSchema(dialect: SqlDialect): SchemaDefinition {
  return {
    schema: "billing",
    tables: [
      {
        name: "invoices",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "customer", type: dialect.idType, suffix: "NOT NULL" },
          { name: "cents", type: "BIGINT", suffix: "NOT NULL" },
        ],
      },
    ],
    indexes: [
      {
        name: "ix_invoices_customer",
        table: "invoices",
        columns: ["customer"],
      },
    ],
  };
}
