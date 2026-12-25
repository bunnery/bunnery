import { openSqlClient } from "@bunnery/sql/connection";
import { dialectFor } from "@bunnery/sql/dialect";

/** A row of the stock table's count. */
interface Row {
  count: number;
}

// One SQLite client, as an app has: every caller shares its one connection.
const dialect = dialectFor("sqlite");
const sql = openSqlClient("sqlite", { url: ":memory:" }, "The shop database");
await sql.unsafe(
  "CREATE TABLE stock (item TEXT PRIMARY KEY, count INTEGER NOT NULL)",
);
await sql.unsafe("INSERT INTO stock VALUES ('tea', 10)");

let taken = () => {};
const updated = new Promise<void>((resolve) => (taken = resolve));
let finish = () => {};
const paid = new Promise<void>((resolve) => (finish = resolve));

// An order takes two teas, then fails before it commits.
const order = dialect
  .transaction(sql, async (tx) => {
    await tx.unsafe("UPDATE stock SET count = count - 2 WHERE item = 'tea'");
    taken();
    await paid;
    throw new Error("the card was declined");
  })
  .catch((error: Error) => console.log("Order rolled back:", error.message));

await updated;

// A tagged template is not guarded: it runs at once and sees the open
// transaction's rows, which are about to be rolled back.
const [early]: Row[] = await sql`SELECT count FROM stock WHERE item = 'tea'`;
console.log("A tagged template saw:", early?.count);

// Another caller's unsafe(), sent now (a query starts when it is awaited or
// its then() is called), waits until the transaction ends.
const read = sql
  .unsafe("SELECT count FROM stock WHERE item = 'tea'")
  .then((rows: Row[]) => rows);

finish();
await order;
const [late] = await read;
console.log("unsafe() waited, and saw:", late?.count);
await sql.close();
