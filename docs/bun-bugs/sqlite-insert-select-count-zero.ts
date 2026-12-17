/**
 * `Bun.SQL` on SQLite reports `count: 0` for an `INSERT … SELECT` that wrote
 * rows, where `changes()` on the same connection has the right number.
 *
 *   bun docs/bun-bugs/sqlite-insert-select-count-zero.ts
 *
 * Exits 1 while the behaviour is present, 0 once it is fixed.
 */
import process from "node:process";
import { SQL } from "bun";

console.log(`Bun ${Bun.version} (${Bun.revision.slice(0, 8)})`);
const sql = new SQL({ adapter: "sqlite", filename: ":memory:" });
await sql.unsafe("CREATE TABLE a (id INTEGER)");
await sql.unsafe("CREATE TABLE b (id INTEGER)");

/** Runs a write; answers with the client's count and SQLite's own. */
async function write(statement: string): Promise<[number, number]> {
  const { count } = (await sql.unsafe(statement)) as { count: number };
  const [row] = (await sql.unsafe("SELECT changes() AS n")) as { n: number }[];
  return [count, row!.n];
}

// The control: a plain insert is counted on every version.
const [plain, plainChanges] = await write("INSERT INTO a VALUES (1), (2)");
console.log(`control  INSERT … VALUES: count ${plain}, changes() ${plainChanges}`);
const [count, changes] = await write("INSERT INTO b SELECT id FROM a");
const ok = count === changes;
console.log(`${ok ? "ok " : "BUG"}  INSERT … SELECT: count ${count}, changes() ${changes}`);
await sql.close();
process.exit(ok ? 0 : 1);
