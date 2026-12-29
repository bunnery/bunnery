/**
 * Keyset pages: a cursor says where a walk stopped, and the next page seeks
 * past it instead of counting rows.
 *
 * ```bash
 * bun 03-cursors/keyset.ts
 * ```
 *
 * - `encodePageCursor(prefix, kind, walk, key)` mints the cursor: the
 *   listing (`kind`), everything that decides the walk (here the tenant and
 *   the order) and the last row's key. `decodePageCursor()` gives the key
 *   back, and refuses with a `ConfigError` a cursor from another listing or
 *   another walk, or one it cannot read, rather than quietly answering page
 *   one.
 * - The cursor is opaque to the client but not secret or signed: it holds
 *   only the walk and the key, which the server checks again.
 * - `keysetAfter(dialect, bind, { columns, values, idColumn, id, direction })`
 *   writes the seek each engine plans as an index range. The id breaks ties,
 *   so rows with the same time are neither skipped nor repeated.
 */
import {
  decodePageCursor,
  encodePageCursor,
  keysetAfter,
} from "@bunnery/sql/cursor";
import { createSchema } from "@bunnery/sql/schema";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { dropTables, engines, prefix } from "../shared/engines";
import type { Engine } from "../shared/engines";

title("keyset cursors");

const PREFIX = "ev1.";

/** One page of `tenant`'s events, after `cursor`, in `direction`. */
async function page(
  engine: Engine,
  table: string,
  tenant: string,
  direction: "asc" | "desc",
  cursor: string | undefined,
) {
  const { dialect, sql } = engine;
  const walk = [tenant, direction];
  const params: (number | string)[] = [tenant];
  const bind = (value: number | string) => {
    params.push(value);
    return dialect.placeholder(params.length);
  };
  let seek = "";
  if (cursor !== undefined) {
    const [at, id] = decodePageCursor(cursor, PREFIX, "events", walk, [
      "number",
      "string",
    ]);
    seek = ` AND ${keysetAfter(dialect, bind, {
      columns: ["at"],
      values: [at as number],
      idColumn: "id",
      id: id as string,
      direction,
    })}`;
  }
  const order = direction === "asc" ? "ASC" : "DESC";
  const rows = await sql.unsafe<{ id: string; at: number }[]>(
    `SELECT id, at FROM ${table} WHERE tenant = ${dialect.placeholder(1)}${seek} ORDER BY at ${order}, id ${order} LIMIT 10`,
    params,
  );
  const last = rows.at(-1);
  return {
    ids: rows.map((row) => row.id),
    next:
      rows.length === 10 && last !== undefined
        ? encodePageCursor(PREFIX, "events", walk, [Number(last.at), last.id])
        : undefined,
  };
}

/** Every page of a walk, by following its cursors. */
async function walkAll(
  engine: Engine,
  table: string,
  tenant: string,
  direction: "asc" | "desc",
) {
  const pages: string[][] = [];
  let cursor: string | undefined;
  do {
    const result = await page(engine, table, tenant, direction, cursor);
    pages.push(result.ids);
    cursor = result.next;
  } while (cursor !== undefined);
  return pages;
}

for (const engine of await engines()) {
  const { adapter, dialect, sql } = engine;
  const table = `${prefix(adapter)}events`;
  try {
    step(`${adapter}: 25 events, five at each time`);
    for (const statement of createSchema(
      {
        tables: [
          {
            name: table,
            primaryKey: ["id"],
            columns: [
              { name: "id", type: dialect.idType, suffix: "NOT NULL" },
              { name: "tenant", type: dialect.idType, suffix: "NOT NULL" },
              { name: "at", type: "INTEGER", suffix: "NOT NULL" },
            ],
          },
        ],
        indexes: [],
      },
      dialect,
    ))
      await sql.unsafe(statement);
    const ids = Array.from(
      { length: 25 },
      (_, i) => `e${String(i).padStart(2, "0")}`,
    );
    for (const [i, id] of ids.entries())
      await sql.unsafe(
        `INSERT INTO ${table} (id, tenant, at) VALUES (${dialect.placeholder(1)}, ${dialect.placeholder(2)}, ${dialect.placeholder(3)})`,
        [id, "acme", 1000 + Math.floor(i / 5)],
      );
    await sql.unsafe(
      `INSERT INTO ${table} (id, tenant, at) VALUES (${dialect.placeholder(1)}, ${dialect.placeholder(2)}, ${dialect.placeholder(3)})`,
      ["x00", "globex", 1000],
    );

    const ascending = await walkAll(engine, table, "acme", "asc");
    show("pages, oldest first", ascending);
    checkEqual(
      "three pages: 10, 10 and 5",
      ascending.map((ids) => ids.length),
      [10, 10, 5],
    );
    checkEqual(
      "every event once, in order, ties broken by id",
      ascending.flat(),
      ids,
    );
    const descending = await walkAll(engine, table, "acme", "desc");
    checkEqual(
      "newest first: the same events reversed",
      descending.flat(),
      [...ids].reverse(),
    );

    step(`${adapter}: cursors from somewhere else are refused`);
    const first = await page(engine, table, "acme", "asc", undefined);
    await checkRejects(
      "acme's cursor used for globex",
      () => page(engine, table, "globex", "asc", first.next),
      { name: "ConfigError" },
    );
    await checkRejects(
      "an ascending cursor used descending",
      () => page(engine, table, "acme", "desc", first.next),
      { name: "ConfigError" },
    );
    await checkRejects(
      "another listing's cursor",
      () =>
        page(
          engine,
          table,
          "acme",
          "asc",
          encodePageCursor(PREFIX, "audit", ["acme", "asc"], [1, "a"]),
        ),
      { name: "ConfigError" },
    );
    await checkRejects(
      "a cursor that does not decode",
      () => page(engine, table, "acme", "asc", `${PREFIX}not-a-cursor`),
      { name: "ConfigError" },
    );
  } finally {
    await dropTables(engine, [table]);
    await engine.close();
  }
}

summary();
