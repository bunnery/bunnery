import { openSqlClient } from "@bunnery/sql/connection";
import {
  decodePageCursor,
  encodePageCursor,
  keysetAfter,
} from "@bunnery/sql/cursor";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";

const url = ":memory:";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
export const sql = openSqlClient(adapter, { url }, "The orders");

await sql.unsafe(`CREATE TABLE orders (
  id ${dialect.idType} NOT NULL PRIMARY KEY,
  shop ${dialect.idType} NOT NULL,
  placed_at ${dialect.timeType} NOT NULL
)`);
// The index the pages walk: one range read per page.
await sql.unsafe("CREATE INDEX ix_orders_shop ON orders (shop, placed_at, id)");

// Seven orders for one shop, an hour apart, and one for another.
const insert = dialect.insertMany("orders", ["id", "shop", "placed_at"], 1);
const start = Date.UTC(2026, 11, 1);
for (let n = 1; n <= 7; n++) {
  await sql.unsafe(insert, [`o${n}`, "ada", start + n * 3_600_000]);
}
await sql.unsafe(insert, ["o8", "lin", start]);

export interface Order {
  id: string;
  shop: string;
  placed_at: number;
}

const PREFIX = "or1."; // change it when the order changes
const SIZE = 3;

/** One page of a shop's orders, newest first. */
export async function listOrders(shop: string, cursor?: string) {
  const params: unknown[] = [shop];
  const bind = (value: unknown) => {
    params.push(value);
    return dialect.placeholder(params.length);
  };
  let after = "";
  if (cursor) {
    // Throws ConfigError for a cursor this list did not make,
    // including one made for another shop.
    const [at, id] = decodePageCursor(
      cursor,
      PREFIX,
      "orders",
      [shop],
      ["number", "string"],
    );
    // decodePageCursor checked the types: narrow them here.
    if (typeof at !== "number" || typeof id !== "string") {
      throw new TypeError("a cursor of another shape");
    }
    const seek = keysetAfter(dialect, bind, {
      columns: ["placed_at"],
      values: [at],
      idColumn: "id",
      id,
      direction: "desc",
    });
    after = `AND ${seek}`;
  }
  const rows: Order[] = await sql.unsafe(
    `SELECT id, shop, placed_at FROM orders
     WHERE shop = ${dialect.placeholder(1)} ${after}
     ORDER BY placed_at DESC, id DESC LIMIT ${SIZE}`,
    params,
  );
  const last = rows.at(-1);
  const next =
    rows.length === SIZE && last
      ? encodePageCursor(PREFIX, "orders", [shop], [last.placed_at, last.id])
      : null;
  return { orders: rows.map((row) => row.id), next };
}
