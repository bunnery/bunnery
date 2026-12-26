import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";

// Version 2 of the table: `name` became `full_name`,
// and `email` is new.
export function usersSchema(
  dialect: SqlDialect,
  version: 1 | 2,
): SchemaDefinition {
  const name = version === 1 ? "name" : "full_name";
  const columns = [
    { name: "id", type: dialect.idType, suffix: "NOT NULL" },
    { name, type: dialect.longTextType },
  ];
  if (version === 2) {
    columns.push({ name: "email", type: dialect.longTextType });
  }
  return {
    tables: [{ name: "users", primaryKey: ["id"], columns }],
    indexes: [],
  };
}
