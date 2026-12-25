/**
 * Identifier columns in the wrong collation on MySQL and MariaDB, found,
 * warned about once, and repaired.
 *
 * ```bash
 * bun 04-connections/collation.ts
 * EXAMPLE_MYSQL_URL=mysql://user:pass@localhost:3307/app bun 04-connections/collation.ts
 * ```
 *
 * - An identifier column (`dialect.idType`) compares exactly, code point by
 *   code point. A table made by hand, or by an old version, in a
 *   case-insensitive collation such as `utf8mb4_general_ci` finds `ORD-1`
 *   when asked for `ord-1`: a correctness problem, not a storage one.
 * - `readColumns()` reads the columns, `collationDrift()` lists the ones in
 *   another collation than the definition declares, and
 *   `collationDriftWarning()` words the warning with the call that repairs
 *   them: a sync with `alterColumns: true`, which rewrites the table.
 * - `createCollationGuard(name)` makes sure a process says it once per set of
 *   tables: `claim(key)` is true the first time only. The set lives on
 *   `globalThis` under the name, so two copies of a package share it.
 * - The guard runs without a server; the drift runs on MySQL and MariaDB when
 *   their URLs are set (Postgres and SQLite report no drift here).
 */
import type { SchemaDefinition } from "@bunnery/sql/schema";
import {
  collationDrift,
  collationDriftWarning,
  createCollationGuard,
  readColumns,
  resolveSyncOptions,
  syncSqlSchema,
} from "@bunnery/sql/sync";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { dropTables, prefix, server } from "../shared/engines";

title("collation drift");

/* ------------------------------------------------------------------ */
step("the guard: once per set of tables, per process");
const guard = createCollationGuard("example/collation-warned");
const key = "mysql://db.internal:3306/orders#orders_jobs,orders_kv";
checkEqual(
  "claim: the first time only",
  [guard.claim(key), guard.claim(key), guard.claim(`${key},orders_more`)],
  [true, false, true],
);
const again = createCollationGuard("example/collation-warned");
checkEqual(
  "a second guard of the same name shares the set",
  again.claim(key),
  false,
);
guard.note(["mysql://db.internal:3306/billing#billing_jobs"]);
checkEqual(
  "keys noted as checked (handed over from a parent) are not warned",
  guard.claim("mysql://db.internal:3306/billing#billing_jobs"),
  false,
);
guard.reset();
checkEqual("after reset, warned again", guard.claim(key), true);

/* ------------------------------------------------------------------ */
for (const adapter of ["mysql", "mariadb"] as const) {
  const engine = await server(adapter);
  if (engine === undefined) continue;
  const { dialect, sql } = engine;
  const orders = `${prefix(adapter)}orders`;
  const definition: SchemaDefinition = {
    tables: [
      {
        name: orders,
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "note", type: dialect.nameType },
        ],
      },
    ],
    indexes: [],
  };
  try {
    step(`${adapter}: a table made in a case-insensitive collation`);
    await sql.unsafe(
      `CREATE TABLE ${orders} (id VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL, note ${dialect.nameType}, PRIMARY KEY (id))`,
    );
    await sql.unsafe(
      `INSERT INTO ${orders} (id, note) VALUES ('ORD-1', 'paid')`,
    );
    const found = await sql.unsafe<
      {
        id: string;
      }[]
    >(`SELECT id FROM ${orders} WHERE id = ?`, ["ord-1"]);
    checkEqual(
      "asked for ord-1, it finds ORD-1",
      found.map((row) => row.id),
      ["ORD-1"],
    );

    const drift = collationDrift(
      dialect,
      definition.tables,
      await readColumns(engine.backend, dialect, [orders]),
    );
    show("collationDrift", drift);
    checkEqual(
      "the id column, in another collation than declared",
      drift.map((entry) => [entry.column, entry.found]),
      [["id", "utf8mb4_general_ci"]],
    );
    const warning = collationDriftWarning(drift, `${adapter} orders table`);
    show("the warning", warning.message);
    check(
      "it names the column",
      warning.message.includes("id"),
      warning.message,
    );

    step(`${adapter}: repaired by a sync with alterColumns`);
    const safe = await syncSqlSchema(
      engine.backend,
      dialect,
      definition,
      resolveSyncOptions({}),
    );
    check(
      "a default sync reports it as blocking and leaves it",
      safe.some(
        (change) =>
          change.collation !== undefined && change.blocking && !change.applied,
      ),
      safe,
    );
    await syncSqlSchema(
      engine.backend,
      dialect,
      definition,
      resolveSyncOptions({ alterColumns: true }),
    );
    checkEqual(
      "no drift after it",
      collationDrift(
        dialect,
        definition.tables,
        await readColumns(engine.backend, dialect, [orders]),
      ),
      [],
    );
    const exact = await sql.unsafe<
      {
        id: string;
      }[]
    >(`SELECT id FROM ${orders} WHERE id = ?`, ["ord-1"]);
    checkEqual("ord-1 no longer finds ORD-1", exact.length, 0);
  } finally {
    await dropTables(engine, [orders]);
    await engine.close();
  }
}

summary();
