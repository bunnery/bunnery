/**
 * Tables described as data: `createSchema()` renders them, and
 * `syncSqlSchema()` brings a database made by an older definition up to the
 * new one.
 *
 * ```bash
 * bun 02-schemas/create-and-sync.ts
 * ```
 *
 * - Every statement `createSchema()` renders can run again: `CREATE TABLE
 *   IF NOT EXISTS`, and `CREATE INDEX IF NOT EXISTS` where the engine has it
 *   (MySQL and MariaDB do not: a duplicate index is told apart with
 *   `dialect.isDuplicateIndex`).
 * - A sync adds missing columns and indexes, drops the indexes it named
 *   (`ix_…`) that left the definition, and leaves an index added by hand
 *   alone. A column whose type changed is reported `blocking: true` and
 *   changed only with `alterColumns: true`, since the rewrite locks out
 *   every reader and writer.
 * - `dryRun: true` reports every change and applies none, so it is a plan.
 * - `quoteIdentifiers: true` quotes table and column names, for a schema
 *   whose names are reserved words or mixed case.
 */
import { createSchema } from "@bunnery/sql/schema";
import type { SchemaDefinition } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import type { SchemaChange } from "@bunnery/sql/sync";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { dropTables, engines, prefix } from "../shared/engines";
import type { Engine } from "../shared/engines";

title("table definitions and the schema sync");

/** Runs `statements`, letting a duplicate index pass where there is no IF NOT EXISTS. */
async function run(engine: Engine, statements: readonly string[]) {
  for (const statement of statements) {
    try {
      await engine.sql.unsafe(statement);
    } catch (error) {
      if (!engine.dialect.isDuplicateIndex(error)) throw error;
    }
  }
}

/** The changes, one line each. */
const lines = (changes: readonly SchemaChange[]) =>
  changes.map(
    (change) =>
      `${change.kind} ${change.target}${change.blocking ? " (blocking)" : ""}${change.applied ? "" : " (not applied)"}`,
  );

for (const engine of await engines()) {
  const { adapter, dialect, sql } = engine;
  const notes = `${prefix(adapter)}notes`;
  const people = `${prefix(adapter)}people`;

  /** What version 1 of the app created. */
  const v1: SchemaDefinition = {
    tables: [
      {
        name: notes,
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "tenant", type: dialect.idType, suffix: "NOT NULL" },
          { name: "views", type: "INTEGER" },
        ],
      },
    ],
    indexes: [{ name: "ix_notes_tenant", table: notes, columns: ["tenant"] }],
  };
  /** Version 2: a column more, its index replaced, and a wider counter. */
  const v2: SchemaDefinition = {
    tables: [
      {
        name: notes,
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "tenant", type: dialect.idType, suffix: "NOT NULL" },
          { name: "views", type: "BIGINT" },
          { name: "title", type: dialect.idType },
        ],
      },
    ],
    indexes: [
      {
        name: "ix_notes_tenant_title",
        table: notes,
        columns: ["tenant", "title"],
      },
    ],
  };

  try {
    step(`${adapter}: version 1, created twice`);
    const statements = createSchema(v1, dialect);
    show("the statements", statements);
    await run(engine, statements);
    await run(engine, statements);
    check("the second run changed nothing and refused nothing", true);
    // An index an operator added by hand: no ix_ prefix, so never touched.
    await sql.unsafe(`CREATE INDEX hand_${notes} ON ${notes} (views)`);

    step(`${adapter}: the sync's plan for version 2`);
    const plan = await syncSqlSchema(
      engine.backend,
      dialect,
      v2,
      resolveSyncOptions({ dryRun: true }),
    );
    show("the plan", lines(plan));
    checkEqual(
      "it would add the column and the new index, and drop the retired one",
      plan
        .filter((change) => change.kind !== "alter-column")
        .map((change) => `${change.kind} ${change.target}`)
        .sort(),
      [
        "add-column title",
        "create-index ix_notes_tenant_title",
        "drop-index ix_notes_tenant",
      ],
    );
    checkEqual(
      "a dry run applies nothing",
      plan.filter((change) => change.applied).length,
      0,
    );
    checkEqual(
      "an index build blocks writers on SQLite alone, and says so",
      plan.find((change) => change.kind === "create-index")?.blocking,
      adapter === "sqlite",
    );

    step(`${adapter}: the sync, safe by default`);
    const applied = await syncSqlSchema(
      engine.backend,
      dialect,
      v2,
      resolveSyncOptions({}),
    );
    show("what it did", lines(applied));
    const retype = applied.filter((change) => change.kind === "alter-column");
    check(
      "a type change, if the engine sees one, is blocking and left for alterColumns",
      retype.every((change) => change.blocking && !change.applied),
      lines(retype),
    );
    check(
      "every other change was applied",
      applied
        .filter((change) => change.kind !== "alter-column")
        .every((change) => change.applied),
      lines(applied),
    );
    const again = await syncSqlSchema(
      engine.backend,
      dialect,
      v2,
      resolveSyncOptions({}),
    );
    checkEqual(
      "a second sync finds only what it was told to leave",
      again.filter((change) => change.kind !== "alter-column").length,
      0,
    );
    if (retype.length > 0) {
      const rewritten = await syncSqlSchema(
        engine.backend,
        dialect,
        v2,
        resolveSyncOptions({ alterColumns: true }),
      );
      check(
        "with alterColumns: true the column is rewritten",
        rewritten.some(
          (change) => change.kind === "alter-column" && change.applied,
        ),
        lines(rewritten),
      );
    }
    await sql.unsafe(
      `INSERT INTO ${notes} (id, tenant, views, title) VALUES (${dialect.placeholder(1)}, ${dialect.placeholder(2)}, ${dialect.placeholder(3)}, ${dialect.placeholder(4)})`,
      ["n1", "acme", 1, "Shopping list"],
    );
    checkEqual(
      "the new column is there",
      (await sql.unsafe<{ title: string }[]>(`SELECT title FROM ${notes}`))[0]
        ?.title,
      "Shopping list",
    );
    const indexes = await sql.unsafe<{ name: string }[]>(
      dialect.describeIndexes(notes),
      [notes],
    );
    const names = indexes.map((row) => row.name);
    show("the indexes now", names);
    check(
      "the hand-made index is still there",
      names.includes(`hand_${notes}`),
      names,
    );
    check(
      "the retired ix_notes_tenant is gone",
      !names.includes("ix_notes_tenant"),
      names,
    );

    step(`${adapter}: quoteIdentifiers for reserved and mixed-case names`);
    const quoted: SchemaDefinition = {
      tables: [
        {
          name: people,
          primaryKey: ["id"],
          columns: [
            { name: "id", type: dialect.idType, suffix: "NOT NULL" },
            { name: "order", type: "INTEGER" },
            { name: "emailVerified", type: "INTEGER" },
          ],
        },
      ],
      indexes: [],
    };
    const [create] = createSchema(quoted, dialect, { quoteIdentifiers: true });
    show("the statement", create);
    check(
      "the reserved and mixed-case names are quoted",
      create?.includes(dialect.quote("order")) === true &&
        create.includes(dialect.quote("emailVerified")),
      create,
    );
    await run(
      engine,
      createSchema(quoted, dialect, { quoteIdentifiers: true }),
    );
    checkEqual(
      "a sync with the same option finds nothing to do",
      (
        await syncSqlSchema(
          engine.backend,
          dialect,
          quoted,
          resolveSyncOptions({ quoteIdentifiers: true }),
        )
      ).length,
      0,
    );
  } finally {
    await dropTables(engine, [notes, people]);
    await engine.close();
  }
}

summary();
