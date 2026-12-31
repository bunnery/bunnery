import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition, TableDefinition } from "@bunnery/sql/schema";

export function usersTable(dialect: SqlDialect): TableDefinition {
  return {
    name: "users",
    primaryKey: ["id"],
    columns: [
      { name: "id", type: dialect.idType, suffix: "NOT NULL" },
      { name: "email", type: dialect.idType, suffix: "NOT NULL" },
    ],
  };
}

// New in this version: one account per email address.
export function usersSchema(dialect: SqlDialect): SchemaDefinition {
  return {
    tables: [usersTable(dialect)],
    indexes: [
      {
        name: "ix_users_email",
        table: "users",
        columns: ["email"],
        unique: true,
      },
    ],
  };
}
