/**
 * A JavaScript array given as a parameter of `sql.unsafe()` is sent to
 * Postgres as bare comma-separated text (`a,b`), not as an array literal
 * (`{"a","b"}`), so the server refuses it for a `text[]` parameter.
 *
 *   POSTGRES_URL=postgres://… bun docs/bun-bugs/sql-unsafe-array-parameter-bare-csv.ts
 *
 * Needs a Postgres server; it only runs `SELECT`s. Exits 1 while the
 * behaviour is present, 0 once it is fixed, 2 with no POSTGRES_URL.
 */
import process from "node:process";
import { SQL } from "bun";

console.log(`Bun ${Bun.version} (${Bun.revision.slice(0, 8)})`);
const url = process.env.POSTGRES_URL;
if (url === undefined) {
  console.log("Set POSTGRES_URL to a Postgres server.");
  process.exit(2);
}

const sql = new SQL(url, { max: 1 });

/** What `SELECT $1::text[]` answers for `value`, as JSON, or the error. */
async function roundTrip(value: unknown): Promise<string> {
  try {
    const rows = await sql.unsafe<{ a: unknown }[]>("SELECT $1::text[] AS a", [
      value,
    ]);
    return JSON.stringify(rows[0].a);
  } catch (error) {
    return `error: ${(error as Error).message}`;
  }
}

let present = false;
for (const value of [[], ["a"], ["a", "b"], ["{a,b}"]]) {
  const want = JSON.stringify(value);
  const got = await roundTrip(value);
  present ||= got !== want;
  console.log(`${got === want ? "ok " : "BUG"}  ${want} => ${got}`);
}
// The control: the array literal, written out as text, works on every version.
console.log(`control  '{"a","b"}' => ${await roundTrip('{"a","b"}')}`);
await sql.close();
process.exit(present ? 1 : 0);
