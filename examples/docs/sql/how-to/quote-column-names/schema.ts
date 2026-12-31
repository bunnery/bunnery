import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";

// Names other code chose: a reserved word on Postgres (user),
// one on MySQL (key), and one in camelCase (emailVerified).
export function accountsSchema(dialect: SqlDialect): SchemaDefinition {
  return {
    tables: [
      {
        name: "accounts",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "user", type: dialect.idType, suffix: "NOT NULL" },
          { name: "key", type: dialect.idType },
          { name: "emailVerified", type: "INTEGER" },
        ],
      },
    ],
    indexes: [
      {
        name: "ix_accounts_user",
        table: "accounts",
        columns: ["user"],
      },
    ],
  };
}
