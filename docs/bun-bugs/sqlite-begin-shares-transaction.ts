/**
 * `Bun.SQL` on SQLite: a query made on the `SQL` instance while a
 * `sql.begin()` transaction is open runs inside that transaction. It reads
 * the transaction's uncommitted rows, and its own write is rolled back with
 * it.
 *
 *   bun docs/bun-bugs/sqlite-begin-shares-transaction.ts
 *
 * Exits 1 while the behaviour is present, 0 if Bun ever changes it. Bun
 * documents it as intended (oven-sh/bun#51452, closed as not planned).
 */
import process from "node:process";
import { SQL } from "bun";

console.log(`Bun ${Bun.version} (${Bun.revision.slice(0, 8)})`);
const sql = new SQL({ adapter: "sqlite", filename: ":memory:" });
await sql`CREATE TABLE t (who TEXT)`;

// A transaction that writes a row, waits, then fails and rolls back.
const tx = sql
  .begin(async (tx) => {
    await tx`INSERT INTO t VALUES ('in transaction')`;
    await Bun.sleep(50);
    throw new Error("rollback");
  })
  .catch(() => {});

await Bun.sleep(10);
// A query on `sql` itself, not on `tx`, while the transaction is open.
const seen = await sql`SELECT who FROM t`;
await sql`INSERT INTO t VALUES ('outside')`;
await tx;
const after = await sql`SELECT who FROM t`;
await sql.close();

console.log("outside query saw:", JSON.stringify(seen.map((r: { who: string }) => r.who)));
console.log("after rollback:   ", JSON.stringify(after.map((r: { who: string }) => r.who)));
const fixed = seen.length === 0 && after.length === 1;
console.log(fixed ? "ok   the outside query stayed outside" : "BUG  the outside query ran inside the transaction");
process.exit(fixed ? 0 : 1);
