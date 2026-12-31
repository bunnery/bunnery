import type { SqlDialect } from "@bunnery/sql/dialect";

// Both statements, written for whichever database you have.
export function statements(dialect: SqlDialect) {
  // Insert the row, or overwrite its title when the path exists.
  const save = dialect.upsert("pages", ["path", "title"], ["path"], ["title"]);

  // Insert with 1 view, or add 1 to the views already stored.
  // Postgres and SQLite name the stored row; MySQL reads it bare.
  const alias = dialect.upsertAlias;
  const table = alias ? `pages AS ${alias}` : "pages";
  const stored = alias ? `${alias}.views` : "views";
  const added = dialect.upsertIncoming("views");
  const onConflict = dialect.upsertOnConflict(["path"]);
  const path = dialect.placeholder(1);
  const count = `INSERT INTO ${table} (path, title, views)
    VALUES (${path}, '', 1)
    ${onConflict} views = ${stored} + ${added}`;

  return { save, count };
}
