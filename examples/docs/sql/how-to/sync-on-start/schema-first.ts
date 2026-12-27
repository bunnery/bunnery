import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";

export function blogSchema(dialect: SqlDialect): SchemaDefinition {
  return {
    tables: [
      {
        name: "posts",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "title", type: dialect.longTextType },
          { name: "views", type: "INTEGER" },
        ],
      },
    ],
    indexes: [],
  };
}
