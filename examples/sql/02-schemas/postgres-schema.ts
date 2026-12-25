/**
 * Tables in a Postgres schema of their own: the definition's `schema`, and
 * `qualifiedTable()` for a driver's own statements.
 *
 * ```bash
 * bun 02-schemas/postgres-schema.ts
 * EXAMPLE_POSTGRES_URL=postgres://user:pass@localhost:5432/app bun 02-schemas/postgres-schema.ts
 * ```
 *
 * - With `schema`, the first statement creates the schema when it is
 *   missing, and every table and index is written `"<schema>".<table>`.
 *   The name is used exactly as given (it is quoted); one starting `pg_`,
 *   longer than 63 characters or not an identifier is refused with a
 *   `ConfigError`, as is a `schema` on MySQL, MariaDB or SQLite, where a
 *   table lives in the connection's database.
 * - `syncSqlSchema()` reads and repairs the tables in that schema alone: a
 *   table of the same name elsewhere on the `search_path` is neither read
 *   nor touched: here, an `audit` table in another schema.
 * - The refusals run without a server. The part on Postgres runs when
 *   `EXAMPLE_POSTGRES_URL` is set, and drops its schema by its exact name at
 *   the end.
 */
import process from "node:process";
import { dialectFor } from "@bunnery/sql/dialect";
import { createSchema, qualifiedTable } from "@bunnery/sql/schema";
import type { SchemaDefinition } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { server } from "../shared/engines";

title("a Postgres schema");

/** A definition of one table, `audit`, in `schema`. */
const definition = (
  schema: string | undefined,
  adapter: "postgres" | "mysql" | "mariadb" | "sqlite" = "postgres",
): SchemaDefinition => {
  const dialect = dialectFor(adapter);
  return {
    schema,
    tables: [
      {
        name: "audit",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "tenant", type: dialect.idType, suffix: "NOT NULL" },
        ],
      },
    ],
    indexes: [{ name: "ix_audit_tenant", table: "audit", columns: ["tenant"] }],
  };
};

/* ------------------------------------------------------------------ */
step("the statements, and qualifiedTable()");
const postgres = dialectFor("postgres");
const statements = createSchema(definition("Billing"), postgres);
show("createSchema", statements);
check(
  "the table and its index are in the schema, quoted as given",
  statements.some((statement) => statement.includes('"Billing".audit')) &&
    statements.some((statement) => statement.includes('ON "Billing".audit')),
  statements,
);
checkEqual(
  "qualifiedTable",
  qualifiedTable(postgres, "Billing", "audit"),
  '"Billing".audit',
);
checkEqual(
  "without a schema, the name alone: the search_path decides",
  qualifiedTable(postgres, undefined, "audit"),
  "audit",
);

/* ------------------------------------------------------------------ */
step("what is refused");
for (const adapter of ["mysql", "mariadb", "sqlite"] as const)
  await checkRejects(
    `a schema on ${adapter}`,
    () => createSchema(definition("billing", adapter), dialectFor(adapter)),
    { name: "ConfigError" },
  );
await checkRejects(
  "a name starting pg_",
  () => createSchema(definition("pg_billing"), postgres),
  { name: "ConfigError" },
);
await checkRejects(
  "a name of 64 characters",
  () => createSchema(definition("s".repeat(64)), postgres),
  { name: "ConfigError" },
);
await checkRejects(
  "a name that is not an identifier",
  () => createSchema(definition('billing"; DROP TABLE users; --'), postgres),
  { name: "ConfigError" },
);

/* ------------------------------------------------------------------ */
const engine = await server("postgres");
if (engine !== undefined) {
  const { sql } = engine;
  const schema = `bun_sql_example_${process.pid}`;
  const other = `bun_sql_example_${process.pid}_other`;
  const twin = qualifiedTable(postgres, other, "audit");
  try {
    step("on Postgres: the schema created, and synced alone");
    for (const statement of createSchema(definition(schema), postgres))
      await sql.unsafe(statement);
    const found = await sql.unsafe<{ nspname: string }[]>(
      "SELECT nspname FROM pg_namespace WHERE nspname = $1",
      [schema],
    );
    checkEqual("the schema was created", found.length, 1);

    const audit = qualifiedTable(postgres, schema, "audit");
    await sql.unsafe(`INSERT INTO ${audit} (id, tenant) VALUES ($1, $2)`, [
      "a1",
      "acme",
    ]);
    checkEqual(
      "a driver's own statement reaches the table through qualifiedTable",
      (
        await sql.unsafe<
          {
            tenant: string;
          }[]
        >(`SELECT tenant FROM ${audit}`)
      )[0]?.tenant,
      "acme",
    );
    checkEqual(
      "createSchema again changes nothing",
      await (async () => {
        for (const statement of createSchema(definition(schema), postgres))
          await sql.unsafe(statement);
        return (
          await sql.unsafe<
            {
              n: number;
            }[]
          >(`SELECT count(*)::int AS n FROM ${audit}`)
        )[0]?.n;
      })(),
      1,
    );

    // A table of the same name in another schema, with an index the
    // definition does not list: the sync of the first schema must not see it.
    await sql.unsafe(`CREATE SCHEMA "${other}"`);
    await sql.unsafe(
      `CREATE TABLE ${twin} (id TEXT NOT NULL, tenant TEXT NOT NULL)`,
    );
    await sql.unsafe(`CREATE INDEX ix_audit_old ON ${twin} (tenant)`);
    const v2: SchemaDefinition = {
      ...definition(schema),
      tables: [
        {
          name: "audit",
          primaryKey: ["id"],
          columns: [
            { name: "id", type: postgres.idType, suffix: "NOT NULL" },
            { name: "tenant", type: postgres.idType, suffix: "NOT NULL" },
            { name: "at", type: postgres.timeType },
          ],
        },
      ],
    };
    const changes = await syncSqlSchema(
      engine.backend,
      postgres,
      v2,
      resolveSyncOptions({}),
    );
    show(
      "the sync",
      changes.map((change) => change.statement),
    );
    checkEqual(
      "it added the column, in the schema",
      changes.map((change) => [change.kind, change.applied]),
      [["add-column", true]],
    );
    check(
      "its statement names the schema",
      changes[0]?.statement.includes(`"${schema}".audit`) === true,
      changes[0]?.statement,
    );
    const columns = await sql.unsafe<{ column_name: string }[]>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'audit' ORDER BY ordinal_position",
      [schema],
    );
    checkEqual(
      "the schema's table has the new column",
      columns.map((column) => column.column_name),
      ["id", "tenant", "at"],
    );
    const twinColumns = await sql.unsafe<{ column_name: string }[]>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'audit' ORDER BY ordinal_position",
      [other],
    );
    checkEqual(
      "the audit table in the other schema has no new column",
      twinColumns.map((column) => column.column_name),
      ["id", "tenant"],
    );
    const twinIndexes = await sql.unsafe<{ indexname: string }[]>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = $1",
      [other],
    );
    checkEqual(
      "and keeps its ix_ index",
      twinIndexes.map((index) => index.indexname),
      ["ix_audit_old"],
    );
  } finally {
    await sql.unsafe(`DROP SCHEMA IF EXISTS "${other}" CASCADE`);
    await sql.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await engine.close();
  }
}

summary();
