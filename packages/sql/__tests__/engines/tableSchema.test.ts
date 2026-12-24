/**
 * `SchemaDefinition.schema`: tables in a Postgres schema of their own. On
 * Postgres (when its URL is set): `createSchema` creates the schema and the
 * tables in it, a sync reads that schema's catalog alone and names every
 * table in it, and two schemas holding the same table names stay apart. With
 * negative controls: the same definition without the schema reads the
 * connection's `search_path` and finds none of the tables, and a drift built
 * on purpose in one schema is reported there and not in its twin.
 *
 * Without a server: the refusals (a malformed or reserved name, an engine
 * without schemas) and the statements' shape.
 *
 * Each case's schemas are this run's own (`bun_sql_test_<pid>_<n>_s`),
 * dropped by exact name when it ends.
 */
import type { SQL } from "bun";
import type { SchemaDefinition } from "../../lib/index";
import type { SqlBackend } from "../helpers/backends";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import {
  createSchema,
  dialectFor,
  qualifiedTable,
  readColumns,
  resolveSyncOptions,
  syncSqlSchema,
} from "../../lib/index";
import { clientFor, forEachSqlBackend, runPrefix } from "../helpers/backends";
import {
  backendOf,
  fixtureDefinition,
  fixtureTables,
  runStatements,
} from "../helpers/fixture";

/** The fixture under `prefix`, in `schema`. */
function inSchema(
  prefix: string,
  schema: string | undefined,
): SchemaDefinition {
  const definition = fixtureDefinition(prefix, dialectFor("postgres"));
  return schema === undefined ? definition : { ...definition, schema };
}

describe("a table schema without a server", () => {
  const postgres = dialectFor("postgres");

  it("names every table in the schema, the schema quoted, and creates the schema first", () => {
    const statements = createSchema(inSchema("p_", "app_cache"), postgres);
    expect(statements[0]).toStartWith("DO $bunnery$");
    expect(statements[0]).toContain(`CREATE SCHEMA "app_cache"`);
    expect(statements[0]).toContain("WHERE nspname = 'app_cache'");
    expect(statements[1]).toStartWith(
      `CREATE TABLE IF NOT EXISTS "app_cache".p_items (`,
    );
    expect(statements[2]).toStartWith(
      `CREATE TABLE IF NOT EXISTS "app_cache".p_log (`,
    );
    for (const index of statements.slice(3)) {
      expect(index).toMatch(
        /^CREATE INDEX IF NOT EXISTS ix_p_\w+ ON "app_cache"\.p_\w+ \(/,
      );
    }
  });

  it("without a schema, the statements are what they were", () => {
    const statements = createSchema(inSchema("p_", undefined), postgres);
    expect(statements[0]).toStartWith("CREATE TABLE IF NOT EXISTS p_items (");
    expect(statements.join("\n")).not.toMatch(/DO \$|"\w+"\./);
  });

  it("quotes a reserved word, and the table as quoteIdentifiers asks", () => {
    expect(qualifiedTable(postgres, "user", "t")).toBe(`"user".t`);
    expect(qualifiedTable(postgres, "user", "t", postgres.quote)).toBe(
      `"user"."t"`,
    );
    expect(qualifiedTable(postgres, undefined, "t")).toBe("t");
    const [, table] = createSchema(inSchema("p_", "user"), postgres, {
      quoteIdentifiers: true,
    });
    expect(table).toStartWith(`CREATE TABLE IF NOT EXISTS "user"."p_items" (`);
  });

  it("the catalog queries take the schema as one more parameter", () => {
    expect(postgres.describeColumns(["a", "b"], "s")).toContain(
      "table_schema = $3",
    );
    expect(postgres.describeColumns(["a", "b"])).toContain(
      "current_schemas(false)",
    );
    expect(postgres.describeIndexes("a", "s")).toContain("schemaname = $2");
    expect(postgres.describeIndexes("a")).toContain("current_schemas(false)");
    expect(postgres.dropIndex("ix_a", "a", "s")).toBe(
      `DROP INDEX CONCURRENTLY IF EXISTS "s".ix_a`,
    );
    expect(postgres.dropIndex("ix_a", "a")).toBe(
      "DROP INDEX CONCURRENTLY IF EXISTS ix_a",
    );
  });

  it.each([
    ["a dot", "app.cache"],
    ["a quote", 'app"cache'],
    ["a leading digit", "1cache"],
    ["the empty string", ""],
    ["64 characters", "s".repeat(64)],
  ])("refuses a schema name with %s", (_what, schema) => {
    expect(() => createSchema(inSchema("p_", schema), postgres)).toThrow(
      `The SQL schema's schema name must be letters, digits and _, not starting with a digit, at most 63 characters; got ${JSON.stringify(schema)}`,
    );
  });

  it("refuses a pg_ schema, which Postgres keeps for its own", () => {
    expect(() => createSchema(inSchema("p_", "PG_cache"), postgres)).toThrow(
      `The SQL schema's schema name must not start with pg_, which Postgres keeps for its own schemas; got "PG_cache"`,
    );
  });

  it.each(["mysql", "mariadb", "sqlite"] as const)(
    "refuses a schema on %s, in createSchema and in the catalog queries",
    (engine) => {
      const dialect = dialectFor(engine);
      const definition = {
        ...fixtureDefinition("p_", dialect),
        schema: "app_cache",
      };
      expect(() => createSchema(definition, dialect)).toThrow(
        `A table schema is a Postgres option, so the schema "app_cache" cannot be used on ${engine}`,
      );
      for (const query of [
        () => dialect.describeColumns(["a"], "app_cache"),
        () => dialect.describeIndexes("a", "app_cache"),
        () => dialect.dropIndex("ix_a", "a", "app_cache"),
      ]) {
        expect(query).toThrow(
          /^A table schema is a Postgres option: .*, so the schema "app_cache" cannot be used$/,
        );
      }
    },
  );
});

/** Registers the Postgres cases. */
function registerSuite(backend: SqlBackend): void {
  if (backend.name !== "postgres") {
    return;
  }
  const dialect = dialectFor("postgres");
  let client: SQL | undefined;
  /** The engine's client, opened on first use and closed when the file ends. */
  const sql = (): SQL => (client ??= clientFor(backend));
  /** Schemas the running case made, dropped (with their tables) as it ends. */
  const schemas: string[] = [];
  /** Tables the running case made, or may have made, outside a schema of its own. */
  const tables: string[] = [];

  /** A fresh schema name of this run's, recorded for dropping. */
  const schemaName = (): string => {
    const name = `${runPrefix()}s`;
    schemas.push(name);
    return name;
  };

  /**
   * Creates the fixture under `prefix` in `schema`. Its tables are recorded
   * for dropping outside the schemas too: where a case made them there on
   * purpose, and where a planted fault (a negative control) did.
   */
  const create = async (prefix: string, schema: string | undefined) => {
    const { items, log } = fixtureTables(prefix);
    tables.push(items, log);
    await runStatements(
      sql(),
      dialect,
      createSchema(inSchema(prefix, schema), dialect),
    );
  };

  /** Syncs the fixture under `prefix` in `schema`. */
  const sync = async (
    prefix: string,
    schema: string | undefined,
    options: Parameters<typeof resolveSyncOptions>[0] = {},
  ) =>
    await syncSqlSchema(
      backendOf(sql()),
      dialect,
      inSchema(prefix, schema),
      resolveSyncOptions(options),
    );

  /** `schema.table` for every table of `prefix`'s, from the catalog. */
  const placed = async (prefix: string): Promise<string[]> =>
    (
      await sql().unsafe<{ t: string }[]>(
        "SELECT table_schema || '.' || table_name AS t FROM information_schema.tables WHERE table_name LIKE $1 ORDER BY 1",
        [`${prefix}%`],
      )
    ).map((row) => row.t);

  afterEach(async () => {
    for (const table of tables.splice(0)) {
      await sql()
        .unsafe(`DROP TABLE IF EXISTS ${table}`)
        .catch(() => undefined);
    }
    for (const schema of schemas.splice(0)) {
      await sql()
        .unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        .catch(() => undefined);
    }
  });

  afterAll(async () => {
    await client?.close();
  });

  describe("postgres: tables in a schema of their own", () => {
    it("creates the missing schema and the tables in it, and a sync reports no drift", async () => {
      const prefix = runPrefix();
      const schema = schemaName();
      await create(prefix, schema);
      const { items, log } = fixtureTables(prefix);
      expect(await placed(prefix)).toEqual(
        [`${schema}.${items}`, `${schema}.${log}`].sort(),
      );
      expect(await sync(prefix, schema, { dryRun: true })).toEqual([]);
      expect(await sync(prefix, schema, { alterColumns: true })).toEqual([]);
      // Created twice, the schema existing: still nothing to do.
      await create(prefix, schema);
      expect(await sync(prefix, schema)).toEqual([]);
    });

    it("negative control: the same definition without the schema finds none of its tables", async () => {
      const prefix = runPrefix();
      const schema = schemaName();
      await create(prefix, schema);
      const { items, log } = fixtureTables(prefix);
      expect(
        [
          ...(
            await readColumns(backendOf(sql()), dialect, [items, log], schema)
          ).keys(),
        ].sort(),
      ).toEqual([items, log].sort());
      expect(
        (await readColumns(backendOf(sql()), dialect, [items, log])).size,
      ).toBe(0);
      // Read through the search_path, every index looks missing.
      const plan = await sync(prefix, undefined, { dryRun: true });
      expect(plan.map((change) => change.kind)).toEqual(
        Array.from({ length: 4 }, () => "create-index"),
      );
    });

    it("repairs drift in the schema it names, with every statement qualified", async () => {
      const prefix = runPrefix();
      const schema = schemaName();
      await create(prefix, schema);
      const { items, log } = fixtureTables(prefix);
      const q = (table: string) => `"${schema}".${table}`;
      // A missing column, a missing index and a retired ix_ index.
      await sql().unsafe(`ALTER TABLE ${q(log)} DROP COLUMN line`);
      await sql().unsafe(
        dialect.dropIndex(`ix_${prefix}items_at`, q(items), schema),
      );
      await sql().unsafe(
        `CREATE INDEX ix_${prefix}items_old ON ${q(items)} (n)`,
      );
      const plan = await sync(prefix, schema, { dryRun: true });
      expect(
        plan
          .map((change) => `${change.kind} ${change.table}.${change.target}`)
          .sort(),
      ).toEqual(
        [
          `add-column ${log}.line`,
          `create-index ${items}.ix_${prefix}items_at`,
          `drop-index ${items}.ix_${prefix}items_old`,
        ].sort(),
      );
      for (const change of plan) {
        expect(change.statement).toContain(`"${schema}".`);
      }
      expect(
        (await sync(prefix, schema)).every((change) => change.applied),
      ).toBe(true);
      expect(await sync(prefix, schema)).toEqual([]);
    });

    it("a user who may not create schemas: an existing one is used, a missing one is refused with how to make it", async () => {
      // All inside one transaction that is rolled back, the role with it: no
      // role or schema outlives the case. The role has USAGE and CREATE on an
      // existing schema and no CREATE on the database.
      const role = `${runPrefix()}role`;
      const existing = `${runPrefix()}s`;
      const missing = `${runPrefix()}s`;
      /** Carries the outcomes out of the rolled-back transaction. */
      class Outcomes extends Error {
        constructor(
          /** What each statement did: `"ok"` or its error's message. */
          readonly found: Record<string, string>,
        ) {
          super("rolled back");
        }
      }
      const attempt = async (
        tx: SQL,
        label: string,
        statement: string,
        found: Record<string, string>,
      ) => {
        await tx.unsafe("SAVEPOINT attempt");
        try {
          await tx.unsafe(statement);
          found[label] = "ok";
          await tx.unsafe("RELEASE SAVEPOINT attempt");
        } catch (error) {
          found[label] = (error as Error).message;
          await tx.unsafe("ROLLBACK TO SAVEPOINT attempt");
        }
      };
      const outcome = await sql()
        .begin(async (tx) => {
          const found: Record<string, string> = {};
          await tx.unsafe(`CREATE ROLE ${role} NOLOGIN`);
          await tx.unsafe(`CREATE SCHEMA "${existing}"`);
          await tx.unsafe(
            `GRANT USAGE, CREATE ON SCHEMA "${existing}" TO ${role}`,
          );
          await tx.unsafe(`SET LOCAL ROLE ${role}`);
          const [creates, ...rest] = createSchema(
            inSchema("p_", existing),
            dialect,
          );
          await attempt(tx, "existing", creates, found);
          await attempt(tx, "table", rest[0], found);
          // The negative control: the bare statement checks the privilege
          // first, and refuses although the schema exists.
          await attempt(
            tx,
            "bare",
            `CREATE SCHEMA IF NOT EXISTS "${existing}"`,
            found,
          );
          await attempt(
            tx,
            "missing",
            createSchema(
              { tables: [], indexes: [], schema: missing },
              dialect,
            )[0],
            found,
          );
          throw new Outcomes(found);
        })
        .catch((error: unknown) => {
          if (error instanceof Outcomes) {
            return error.found;
          }
          throw error;
        });
      expect(outcome.existing).toBe("ok");
      expect(outcome.table).toBe("ok");
      expect(outcome.bare).toContain("permission denied for database");
      expect(outcome.missing).toBe(
        `The schema "${missing}" does not exist, and the connected user may not create it: create it first (CREATE SCHEMA "${missing}", then GRANT USAGE, CREATE ON SCHEMA "${missing}" to the user), or grant the user CREATE on the database`,
      );
      const [{ n }] = await sql().unsafe<{ n: string }[]>(
        "SELECT count(*) AS n FROM pg_roles WHERE rolname = $1",
        [role],
      );
      expect(Number(n)).toBe(0);
    });

    it("two schemas with the same table names stay apart, and so does the search_path's copy", async () => {
      const prefix = runPrefix();
      const a = schemaName();
      const b = schemaName();
      await create(prefix, a);
      await create(prefix, b);
      await create(prefix, undefined);
      const { items } = fixtureTables(prefix);
      const [{ current }] = await sql().unsafe<{ current: string }[]>(
        "SELECT current_schema() AS current",
      );
      expect(await placed(prefix)).toEqual(
        [a, b, current]
          .flatMap((schema) =>
            [items, fixtureTables(prefix).log].map((t) => `${schema}.${t}`),
          )
          .sort(),
      );
      // A drift in `a` alone: `b` and the unqualified copy report none.
      await sql().unsafe(
        dialect.dropIndex(`ix_${prefix}items_due`, `"${a}".${items}`, a),
      );
      expect(
        (await sync(prefix, a, { dryRun: true })).map((c) => c.target),
      ).toEqual([`ix_${prefix}items_due`]);
      expect(await sync(prefix, b, { dryRun: true })).toEqual([]);
      expect(await sync(prefix, undefined, { dryRun: true })).toEqual([]);
      // Rows stay in their own schema.
      await sql().unsafe(
        `INSERT INTO "${a}".${items} (id, at) VALUES ('only-a', 1)`,
      );
      const count = async (schema: string) =>
        Number(
          (
            await sql().unsafe<{ c: string }[]>(
              `SELECT count(*) AS c FROM "${schema}".${items}`,
            )
          )[0].c,
        );
      expect([await count(a), await count(b)]).toEqual([1, 0]);
    });
  });
}

await forEachSqlBackend(registerSuite);
