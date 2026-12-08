import type { SqlDialect } from "@kingsleyweb/bun-sql/dialect";
import type { SchemaDefinition } from "@kingsleyweb/bun-sql/schema";

// The tables, as data. The dialect fills in each database's own types.
export function notesSchema(dialect: SqlDialect): SchemaDefinition {
  return {
    tables: [
      {
        name: "notes",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "title", type: dialect.longTextType, suffix: "NOT NULL" },
          { name: "updated_at", type: dialect.timeType, suffix: "NOT NULL" },
        ],
      },
    ],
    indexes: [
      { name: "ix_notes_updated", table: "notes", columns: ["updated_at"] },
    ],
  };
}
