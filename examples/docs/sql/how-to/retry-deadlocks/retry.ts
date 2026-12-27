import { openSqlClient, withLockRetry } from "@bunnery/sql/connection";
import { dialectFor } from "@bunnery/sql/dialect";

const url = "./counter.sqlite";
const dialect = dialectFor("sqlite");

// Two connections to one file, as two programs would have.
function connect(name: string) {
  return openSqlClient("sqlite", { url }, name);
}
const slow = connect("The slow writer");
const quick = connect("The quick writer");
for (const sql of [slow, quick]) {
  for (const pragma of dialect.pragmas) await sql.unsafe(pragma);
}
await slow.unsafe("CREATE TABLE IF NOT EXISTS counter (n INTEGER NOT NULL)");
await slow.unsafe("DELETE FROM counter");
await slow.unsafe("INSERT INTO counter (n) VALUES (0)");

// The slow writer holds the write lock for 300 ms.
await slow.unsafe("BEGIN IMMEDIATE");
await slow.unsafe("UPDATE counter SET n = n + 1");
async function commit() {
  await slow.unsafe("COMMIT"); // a query runs once awaited
}
setTimeout(() => void commit(), 300);

const add = () => quick.unsafe("UPDATE counter SET n = n + 1");
try {
  await add();
} catch (error) {
  if (!(error instanceof Error)) throw error;
  console.log(`Without a retry: ${error.message}`);
}
await withLockRetry(add);
console.log("With withLockRetry: written");

const rows: { n: number }[] = await quick.unsafe("SELECT n FROM counter");
console.log(`n is ${rows[0]?.n}`);
await Promise.all([slow.close(), quick.close()]);
