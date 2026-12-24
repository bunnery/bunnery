/**
 * Table and index definitions, rendered to DDL
 * (`@bunnery/sql/schema`). Moved from @bunnery/jobs'
 * `drivers/sql/schema.ts` without
 * @bunnery/jobs' own tables, which stay there: a driver describes its tables as
 * data, `createSchema` renders them, and `syncSqlSchema`
 * (`@bunnery/sql/sync`) compares the same description with what a
 * database has, so the two can never disagree about what the schema is.
 */
import type { SqlDialect } from "../dialect/types";
import type { SqlConfigError, SqlErrorOptions } from "../errors";
import { failWith } from "../errors";

/** One column of a table a driver owns. */
export interface ColumnDefinition {
  /** The column's name. */
  name: string;
  /** Its type, in this dialect's spelling. */
  type: string;
  /** Everything after the type — `NOT NULL`, a default, a serial's keywords. */
  suffix?: string;
  /**
   * Whether a sync may propose changing this column's type. Defaults to true.
   *
   * False for a column whose declared type is not what the engine reports
   * back. A serial is the case: Postgres takes `BIGSERIAL PRIMARY KEY` and
   * reports `bigint`, because `bigserial` is shorthand for a column plus a
   * sequence plus a default rather than a type. Comparing the two strings says
   * "different" every time, forever, and the statement it would generate is
   * nonsense.
   */
  retype?: boolean;
}

/** A column of an index that is ordered in a collation other than its own. */
export interface CollatedIndexColumn {
  /** The column's name. */
  name: string;
  /** The collation, exactly as written after `COLLATE`: `"C"`, quotes included. */
  collation: string;
}

/** One index a driver maintains. */
export interface IndexDefinition {
  /** The index's name, unique within the schema. */
  name: string;
  /** The table it is on. */
  table: string;
  /**
   * The columns it covers, in order: a name, or a name with the collation the
   * index orders it in when that is not the column's own.
   */
  columns: (string | CollatedIndexColumn)[];
  /** A partial-index predicate, where the engine has them. */
  predicate?: string;
  /**
   * A unique index: `CREATE UNIQUE INDEX`. Defaults to `false`. A sync
   * creates one that is missing (a `create-index` change, which fails while
   * the table holds duplicates) and never drops a unique index on its own:
   * dropping or changing one is a deliberate migration (#889).
   */
  unique?: boolean;
}

/** One table a driver owns, as data rather than as a DDL string. */
export interface TableDefinition {
  /** The table's name, already prefixed. */
  name: string;
  /** Its columns, in declaration order. */
  columns: ColumnDefinition[];
  /** The columns of its primary key, or none for a table without one. */
  primaryKey: string[];
}

/** Every table and index a driver owns. */
export interface SchemaDefinition {
  /** The tables, in creation order. */
  tables: TableDefinition[];
  /** The indexes, each on one of {@link SchemaDefinition.tables}. */
  indexes: IndexDefinition[];
  /**
   * The Postgres schema the tables are in. Unset by default: the tables are
   * written unqualified, so they are created in, and looked for in, the
   * schemas of the connection's `search_path`.
   *
   * When set, every statement names a table as `"<schema>".<table>`, the
   * schema always quoted, so a reserved word works and the name is used
   * exactly as given: give it as the catalog stores it (lowercase, for a
   * name that would be written unquoted). `createSchema` creates the schema
   * when it is missing, and a sync reads that schema's catalog alone. An
   * index lives in its table's schema, so index names need only be unique
   * there. Letters, digits and `_`, not starting with a digit, at most 63
   * characters, and not starting with `pg_` (Postgres's own); Postgres only:
   * the other engines refuse one.
   */
  schema?: string;
}

/** A schema name {@link SchemaDefinition.schema} accepts. */
const SCHEMA_NAME = /^[a-z_]\w{0,62}$/i;

/**
 * Refuses a schema name the statements could not carry, or one Postgres
 * reserves (`pg_…`); `undefined` passes.
 */
function assertSchemaName(
  schema: string | undefined,
  fail: SqlConfigError,
): void {
  if (schema === undefined) {
    return;
  }
  if (typeof schema !== "string" || !SCHEMA_NAME.test(schema)) {
    throw fail(
      `The SQL schema's schema name must be letters, digits and _, not starting with a digit, at most 63 characters; got ${JSON.stringify(schema)}`,
      { schema },
    );
  }
  if (/^pg_/i.test(schema)) {
    throw fail(
      `The SQL schema's schema name must not start with pg_, which Postgres keeps for its own schemas; got ${JSON.stringify(schema)}`,
      { schema },
    );
  }
}

/** A name as given: what DDL uses without `quoteIdentifiers`. */
const asGiven: IdentifierQuoter = (identifier) => identifier;

/**
 * A table as a statement names it: `"<schema>".<table>` with a schema (the
 * schema quoted with the dialect's `quote`, the table with `quote`), the
 * table alone without one.
 */
export function qualifiedTable(
  dialect: Pick<SqlDialect, "quote">,
  schema: string | undefined,
  table: string,
  quote: IdentifierQuoter = asGiven,
): string {
  return schema === undefined
    ? quote(table)
    : `${dialect.quote(schema)}.${quote(table)}`;
}

/**
 * The statement that creates `schema` when it is missing, and does nothing
 * when it exists: a `DO` block that reads `pg_namespace` before it runs
 * `CREATE SCHEMA`. Not a bare `CREATE SCHEMA IF NOT EXISTS`, which checks
 * the privilege to create one first and so refuses a user without `CREATE`
 * on the database even when the schema is already there. Two connections
 * creating it at once both succeed. A user who may not create it gets an
 * `insufficient_privilege` error saying how to make it. The name is checked
 * by {@link assertSchemaName} first, so it carries no quote.
 */
function createSchemaStatement(schema: string): string {
  const quoted = `"${schema}"`;
  return `DO $bunnery$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = '${schema}') THEN
    BEGIN
      CREATE SCHEMA ${quoted};
    EXCEPTION
      WHEN duplicate_schema OR unique_violation THEN NULL;
      WHEN insufficient_privilege THEN
        RAISE EXCEPTION 'The schema ${quoted} does not exist, and the connected user may not create it: create it first (CREATE SCHEMA ${quoted}, then GRANT USAGE, CREATE ON SCHEMA ${quoted} to the user), or grant the user CREATE on the database'
          USING ERRCODE = 'insufficient_privilege';
    END;
  END IF;
END
$bunnery$`;
}

/** Options for {@link createSchema}. */
export interface CreateSchemaOptions extends SqlErrorOptions {
  /**
   * Tables that already exist, whose indexes are left out (see
   * {@link createSchema}). Empty by default: everything is created.
   */
  readonly existing?: ReadonlySet<string>;
  /**
   * Quote every table and column name in the DDL with the dialect's
   * `quote` (`"user"`, `` `key` ``), for names the engine would fold or
   * refuse: reserved words, mixed case. Index names stay as given. Defaults
   * to `false`, so a definition renders byte for byte as before (#889).
   * Pass the same to the sync (`SchemaSyncOptions.quoteIdentifiers`).
   */
  readonly quoteIdentifiers?: boolean;
}

/** How a name reaches DDL: quoted with the dialect's `quote`, or as given. */
export type IdentifierQuoter = (identifier: string) => string;

/** The quoter `quoteIdentifiers` asks for on `dialect`. */
export function identifierQuoter(
  dialect: Pick<SqlDialect, "quote">,
  quoteIdentifiers: boolean | undefined,
): IdentifierQuoter {
  return quoteIdentifiers === true ? dialect.quote : asGiven;
}

/** How the render functions write names: {@link CreateSchemaOptions.quoteIdentifiers}' quoter, or as given. */
export interface RenderNameOptions {
  /** Writes a table or column name into the DDL (`dialect.quote` to quote it). Default: the name as given. */
  readonly quote?: IdentifierQuoter;
  /** The Postgres schema the table is in ({@link SchemaDefinition.schema}), written quoted before it. Default: none. */
  readonly schema?: string;
}

/** The quoter an options argument names; anything else (a `.map` index) is the name as given. */
function quoterOf(
  options: RenderNameOptions | number | undefined,
): IdentifierQuoter {
  return typeof options === "object" && typeof options.quote === "function"
    ? options.quote
    : asGiven;
}

/**
 * One column, as it appears inside a `CREATE TABLE`.
 *
 * @param options How its name is written. Default: as given. (A `.map`
 *   index in its place is ignored, so `columns.map(renderColumn)` still works.)
 */
export function renderColumn(
  column: ColumnDefinition,
  options?: RenderNameOptions | number,
): string {
  return `${quoterOf(options)(column.name)} ${column.type}${column.suffix ? ` ${column.suffix}` : ""}`;
}

/**
 * One index column as it appears in a `CREATE INDEX`.
 *
 * @param options How its name is written. Default: as given. (A `.map`
 *   index in its place is ignored.)
 */
export function renderIndexColumn(
  column: string | CollatedIndexColumn,
  options?: RenderNameOptions | number,
): string {
  const quote = quoterOf(options);
  return typeof column === "string"
    ? quote(column)
    : `${quote(column.name)} COLLATE ${column.collation}`;
}

/**
 * The `CREATE INDEX` (`CREATE UNIQUE INDEX` for a unique one) for one index
 * definition.
 *
 * @param concurrently Build it without blocking writes, where the engine can (the sync's). Default: `false`.
 * @param options How the table and column names are written; the index's own name stays as given. Default: as given.
 */
export function renderIndex(
  index: IndexDefinition,
  dialect: SqlDialect,
  concurrently = false,
  options?: RenderNameOptions,
): string {
  const quote = quoterOf(options);
  const where = index.predicate ? dialect.partialIndex(index.predicate) : "";
  const how = concurrently ? dialect.concurrentIndex : "";
  const unique = index.unique === true ? "UNIQUE " : "";

  const ifNotExists = dialect.indexIfNotExists ? "IF NOT EXISTS " : "";

  return `CREATE ${unique}INDEX ${how}${ifNotExists}${index.name} ON ${qualifiedTable(dialect, options?.schema, index.table, quote)} (${index.columns.map((column) => renderIndexColumn(column, { quote })).join(", ")})${where}`;
}

/**
 * Statements creating everything a definition describes, each safe to run
 * repeatedly: `CREATE TABLE IF NOT EXISTS` for every table, in order, then
 * `CREATE INDEX` for every index (`IF NOT EXISTS` where the engine has it;
 * on MySQL a repeated one fails, and `SqlDialect.isDuplicateIndex`
 * recognises it). Throws the `ConfigError` (see `errors.ts`) for a table or
 * index with no name, or an index on a table the definition does not define.
 *
 * With a {@link SchemaDefinition.schema}, the first statement creates the
 * schema when it is missing, and every table is named `"<schema>".<table>`;
 * a schema name it cannot carry, or one on an engine other than Postgres, is
 * refused with the `ConfigError`.
 *
 * `options.existing` names tables that were already there, whose indexes are left
 * out. An index the driver defines on a table it did not just create is a new
 * index on a table that may be large and busy, and a plain `CREATE INDEX`
 * blocks every write to it for the whole build — on the first process of an
 * upgrade to connect, before anyone asked for it. That belongs to
 * `syncSchema`, which reports it as a `create-index` change and builds it
 * `CONCURRENTLY` on Postgres. Empty by default: everything is created.
 */
export function createSchema(
  definition: SchemaDefinition,
  dialect: SqlDialect,
  options: CreateSchemaOptions = {},
): string[] {
  const fail = failWith(options);
  assertDefinition(definition, fail);
  const { schema } = definition;
  assertSchemaName(schema, fail);
  if (schema !== undefined && dialect.name !== "postgres") {
    throw fail(
      `A table schema is a Postgres option, so the schema ${JSON.stringify(schema)} cannot be used on ${dialect.name}`,
      { adapter: dialect.name, schema },
    );
  }
  const existing = options.existing ?? new Set<string>();
  const quote = identifierQuoter(dialect, options.quoteIdentifiers);

  return [
    ...(schema === undefined ? [] : [createSchemaStatement(schema)]),
    ...definition.tables.map((table) => {
      const body = [
        ...table.columns.map((column) => renderColumn(column, { quote })),
        ...(table.primaryKey.length > 0
          ? [`PRIMARY KEY (${table.primaryKey.map(quote).join(", ")})`]
          : []),
      ].join(",\n      ");

      return `CREATE TABLE IF NOT EXISTS ${qualifiedTable(dialect, schema, table.name, quote)} (\n      ${body}\n    )`;
    }),
    ...definition.indexes
      .filter((index) => !existing.has(index.table))
      .map((index) => renderIndex(index, dialect, false, { quote, schema })),
  ];
}

/**
 * Refuses a definition that names a table it does not define.
 *
 * The net under a schema definition: an index added on a table the
 * definition forgot, or a name built from something that was never set,
 * would otherwise become DDL around `undefined`.
 */
function assertDefinition(
  definition: SchemaDefinition,
  fail: SqlConfigError,
): void {
  const defined = new Set<string>();
  for (const table of definition.tables) {
    if (typeof table.name !== "string" || table.name.length === 0) {
      throw fail("The SQL schema defines a table with no name", {
        columns: table.columns.map((column) => column.name),
      });
    }
    defined.add(table.name);
  }

  for (const index of definition.indexes) {
    if (typeof index.name !== "string" || index.name.length === 0) {
      throw fail("The SQL schema defines an index with no name", {
        table: index.table,
      });
    }
    if (typeof index.table !== "string" || !defined.has(index.table)) {
      throw fail(
        `The SQL schema's index "${index.name}" is on a table it does not define`,
        { index: index.name, table: index.table },
      );
    }
  }
}
