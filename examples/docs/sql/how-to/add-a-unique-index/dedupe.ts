import { sql } from "./db";

// Keep the first account of each email, remove the others.
// Look at what you delete first: here, u3.
const removed = await sql.unsafe(`DELETE FROM users
  WHERE id NOT IN (SELECT MIN(id) FROM users GROUP BY email)
  RETURNING id`);
console.log(`Removed ${removed.length} duplicate`);
await sql.close();
