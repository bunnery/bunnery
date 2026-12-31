import { dialectFor } from "@bunnery/sql/dialect";

// The same three questions, answered by each database.
for (const adapter of ["postgres", "mysql", "sqlite"] as const) {
  const dialect = dialectFor(adapter);
  console.log(`${adapter}:`);
  console.log(`  placeholder: ${dialect.placeholder(1)}`);
  console.log(`  JSON column: ${dialect.jsonType}`);
  const ignore = dialect.insertIgnore("tags", ["name"]);
  console.log(`  insert, skip if there: ${ignore}`);
}
