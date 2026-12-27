import { createSchema } from "@bunnery/sql/schema";
import { dialect, sql } from "./db";
import { usersTable } from "./schema";

// The table as the first version made it: no index yet.
const first = { tables: [usersTable(dialect)], indexes: [] };
for (const statement of createSchema(first, dialect)) {
  await sql.unsafe(statement);
}
await sql.unsafe(`INSERT INTO users (id, email) VALUES
  ('u1', 'ada@example.com'),
  ('u2', 'lin@example.com'),
  ('u3', 'ada@example.com')`);
console.log("3 users, two with the same email");
await sql.close();
