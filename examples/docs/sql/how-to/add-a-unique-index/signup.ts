import { dialect, sql } from "./db";

const insert = `INSERT INTO users (id, email) VALUES (
  ${dialect.placeholder(1)}, ${dialect.placeholder(2)})`;

try {
  await sql.unsafe(insert, ["u4", "lin@example.com"]);
  console.log("Signed up");
} catch (error) {
  if (!dialect.isUniqueViolation(error)) throw error;
  console.log("That email already has an account");
}
await sql.close();
