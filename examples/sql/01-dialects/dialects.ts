/**
 * One engine's way of doing what engines disagree about: `detectAdapter()`
 * and `dialectFor()`, on SQLite and on each server whose URL is set.
 *
 * ```bash
 * bun 01-dialects/dialects.ts
 * EXAMPLE_POSTGRES_URL=postgres://user:pass@localhost:5432/app bun 01-dialects/dialects.ts
 * ```
 *
 * - `detectAdapter(url)` reads the engine from a URL, a path or
 *   `:memory:`. Any other URL is refused with a `ConfigError` whose
 *   `details.scheme` is the scheme alone, so a typo in a scheme never puts
 *   the URL's password in a log.
 * - The same calls write each engine's own SQL: `upsert`, `insertIgnore`,
 *   `insertMany` with `placeholder`, `jsonIn` and `jsonOut` (a value encoded
 *   once and decoded exactly once, whatever the client hands back), and
 *   `isUniqueViolation`.
 * - `dialect.transaction(sql, fn)` commits what `fn` did, or rolls all of it
 *   back when `fn` throws.
 * - The tables are named with this process's id and dropped at the end.
 */
import { createSchema } from "@bunnery/sql/schema";
import type { SchemaDefinition } from "@bunnery/sql/schema";
import { ConfigError } from "@bunnery/common";
import type { JsonValue } from "@bunnery/common";
import { detectAdapter } from "@bunnery/sql/dialect";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { dropTables, engines, prefix } from "../shared/engines";

title("dialects");

/* ------------------------------------------------------------------ */
step("detectAdapter(): the engine from a URL");
checkEqual(
  "each form",
  [
    "postgres://app@db.internal/app",
    "postgresql://app@db.internal/app",
    "mysql://app@db.internal/app",
    "mariadb://app@db.internal/app",
    "sqlite:///data/app.sqlite",
    "file:./app.sqlite",
    "./app.sqlite",
    ":memory:",
  ].map((url) => detectAdapter(url)),
  [
    "postgres",
    "postgres",
    "mysql",
    "mariadb",
    "sqlite",
    "sqlite",
    "sqlite",
    "sqlite",
  ],
);
const refused = await checkRejects(
  "a scheme with a typo",
  () =>
    detectAdapter(
      "postgress://app:a-password-not-a-real-secret@db.internal/app",
    ),
  { name: "ConfigError" },
);
const details = refused instanceof ConfigError ? refused.details : undefined;
show("the refusal", { message: refused?.message, details });
checkEqual("its details name the scheme alone", details, {
  scheme: "postgress:",
});
check(
  "the password is nowhere in it",
  !`${refused?.message}${JSON.stringify(details)}`.includes("a-password"),
);

/* ------------------------------------------------------------------ */
for (const engine of await engines()) {
  const { adapter, dialect, sql } = engine;
  const settings = `${prefix(adapter)}settings`;
  const events = `${prefix(adapter)}events`;
  const definition: SchemaDefinition = {
    tables: [
      {
        name: settings,
        primaryKey: ["k"],
        columns: [
          { name: "k", type: dialect.idType, suffix: "NOT NULL" },
          { name: "v", type: dialect.jsonType },
        ],
      },
      {
        name: events,
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "kind", type: dialect.idType, suffix: "NOT NULL" },
        ],
      },
    ],
    indexes: [],
  };
  try {
    step(`${adapter}: create, upsert and JSON`);
    for (const statement of createSchema(definition, dialect))
      await sql.unsafe(statement);

    const upsert = dialect.upsert(settings, ["k", "v"], ["k"], ["v"]);
    show("upsert", upsert);
    await sql.unsafe(upsert, [
      "theme",
      dialect.jsonIn({ mode: "dark", size: 14 }),
    ]);
    await sql.unsafe(upsert, [
      "theme",
      dialect.jsonIn({ mode: "light", size: 16 }),
    ]);
    const rows = await sql.unsafe<{ k: string; v: JsonValue }[]>(
      `SELECT k, v FROM ${settings} WHERE k = ${dialect.placeholder(1)}`,
      ["theme"],
    );
    checkEqual("one row, the second value", rows.length, 1);
    checkEqual(
      "jsonOut decodes it once, whatever the client handed back",
      dialect.jsonOut(rows[0]?.v, null),
      { mode: "light", size: 16 },
    );

    step(`${adapter}: insertIgnore, insertMany and a unique violation`);
    const ignore = dialect.insertIgnore(events, ["id", "kind"]);
    await sql.unsafe(ignore, ["e1", "signup"]);
    await sql.unsafe(ignore, ["e1", "a second time"]);
    await sql.unsafe(dialect.insertMany(events, ["id", "kind"], 2), [
      "e2",
      "login",
      "e3",
      "logout",
    ]);
    const kinds = await sql.unsafe<
      {
        id: string;
        kind: string;
      }[]
    >(`SELECT id, kind FROM ${events} ORDER BY id`);
    checkEqual(
      "the ignored insert kept the first row",
      kinds.map((row) => `${row.id}:${row.kind}`),
      ["e1:signup", "e2:login", "e3:logout"],
    );
    let violation: unknown;
    try {
      await sql.unsafe(
        `INSERT INTO ${events} (id, kind) VALUES (${dialect.placeholder(1)}, ${dialect.placeholder(2)})`,
        ["e1", "again"],
      );
    } catch (error) {
      violation = error;
    }
    checkEqual(
      "a plain insert of e1: isUniqueViolation",
      dialect.isUniqueViolation(violation),
      true,
    );

    step(`${adapter}: transaction`);
    await dialect.transaction(sql, async (tx) => {
      await tx.unsafe(ignore, ["e4", "committed"]);
    });
    await checkRejects(
      "a transaction that throws",
      () =>
        dialect.transaction(sql, async (tx) => {
          await tx.unsafe(ignore, ["e5", "rolled back"]);
          throw new Error("the card was declined");
        }),
      { message: /declined/ },
    );
    const after = await sql.unsafe<
      {
        id: string;
      }[]
    >(`SELECT id FROM ${events} ORDER BY id`);
    checkEqual(
      "e4 committed, e5 rolled back",
      after.map((row) => row.id),
      ["e1", "e2", "e3", "e4"],
    );
  } finally {
    await dropTables(engine, [settings, events]);
    await engine.close();
  }
}

summary();
