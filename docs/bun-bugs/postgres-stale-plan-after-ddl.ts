/**
 * Bun's Postgres client keeps a prepared statement whose rows a schema change
 * altered: after `ALTER TABLE … ADD COLUMN`, `SELECT *` on that table fails
 * on that connection for good with "cached plan must not change result
 * type", where a fresh parse would answer.
 *
 *   POSTGRES_URL=postgres://… bun docs/bun-bugs/postgres-stale-plan-after-ddl.ts
 *
 * Needs a Postgres server; it creates one table and drops it. Exits 1 while
 * the behaviour is present, 0 once it is fixed, 2 with no POSTGRES_URL.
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
const table = `stale_plan_${process.pid}_${Date.now()}`;

/** What reading the one row answers, as JSON, or the error. */
async function read(): Promise<string> {
  try {
    const rows = await sql.unsafe<Record<string, number>[]>(
      `SELECT * FROM ${table} WHERE id = $1`,
      [1],
    );
    return JSON.stringify(rows[0]);
  } catch (error) {
    return `error: ${(error as Error).message}`;
  }
}

let present = false;
try {
  await sql.unsafe(`CREATE TABLE ${table} (id int)`);
  await sql.unsafe(`INSERT INTO ${table} VALUES (1)`);
  console.log(`before   ${await read()}`);
  await sql.unsafe(
    `ALTER TABLE ${table} ADD COLUMN extra int NOT NULL DEFAULT 0`,
  );
  for (const attempt of [1, 2]) {
    const got = await read();
    present ||= got.startsWith("error:");
    console.log(`${got.startsWith("error:") ? "BUG" : "ok "} after ${attempt}  ${got}`);
  }
} finally {
  await sql.unsafe(`DROP TABLE IF EXISTS ${table}`).catch(() => undefined);
  await sql.close();
}

console.log(present ? "present" : "fixed");
process.exit(present ? 1 : 0);
