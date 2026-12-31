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
          // Changed: INTEGER was too small for some posts.
          { name: "views", type: "BIGINT" },
          // New: when the post went out.
          { name: "published_at", type: dialect.timeType },
        ],
      },
    ],
    indexes: [
      // New: the latest posts first.
      {
        name: "ix_posts_published",
        table: "posts",
        columns: ["published_at"],
      },
    ],
  };
}
