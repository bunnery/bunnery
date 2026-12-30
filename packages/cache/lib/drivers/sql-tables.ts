/**
 * Table names for the SQL-family drivers (SQLite, Postgres, MySQL, MariaDB):
 * a `prefix` for all of them, or exact names per table through `tables`, as
 * @bunnery/jobs' SQL driver takes them (`tablePrefix` and `tables` there). A name
 * given in `tables` is used as-is and ignores the prefix; every other table
 * keeps `<prefix><table>`.
 *
 * Every name is an SQL identifier (letters, digits and `_`, not starting with
 * a digit, at most 63 characters — Postgres's limit, one under MySQL's), so
 * it can be written into a statement without quoting rules of its own, and
 * no two tables may share one. Index names are derived from their table's
 * name (`ix_<table>_<suffix>`), shortened with a hash of the table name when
 * that would pass 63 characters, so they stay unique and legal on every
 * engine.
 */

/** The tables a SQL-family cache driver keeps. `bus` exists on the polled-bus engines only (SQLite, MySQL, MariaDB). */
export const SQL_CACHE_TABLES = [
  "entries",
  "tags",
  "stamps",
  "locks",
  "bus",
] as const;

/** One of the SQL-family drivers' tables, as the `tables` option names it. */
export type SqlCacheTable = (typeof SQL_CACHE_TABLES)[number];

/** A name for each table, `each` called once per table in {@link SQL_CACHE_TABLES}' order. */
function perTable(
  each: (table: SqlCacheTable) => string,
): Record<SqlCacheTable, string> {
  return {
    entries: each("entries"),
    tags: each("tags"),
    stamps: each("stamps"),
    locks: each("locks"),
    bus: each("bus"),
  };
}

/** Whether `key` names one of `tables`. */
function isTableOf(
  tables: readonly SqlCacheTable[],
  key: string,
): key is SqlCacheTable {
  return tables.some((table) => table === key);
}

/** The longest identifier accepted: Postgres's 63 bytes (MySQL allows 64). */
export const MAX_SQL_IDENTIFIER_LENGTH = 63;

/** An identifier the drivers write unquoted. */
const IDENTIFIER = /^[a-z_]\w*$/i;

/**
 * Validates the Postgres driver's `schema` option and folds it to lower
 * case, as Postgres folds an unquoted name: the statements write it quoted
 * (`"cache".bun_cache_entries`), so a reserved word works, and folded, so
 * `"Cache"` and `cache` are one schema, as they are in hand-written SQL.
 * `undefined` passes. Throws a `TypeError` (naming `what`) for a name that
 * is not an SQL identifier of at most 63 characters, or one starting `pg_`,
 * which Postgres keeps for its own schemas.
 */
export function resolveSqlCacheSchema(
  what: string,
  schema: string | undefined,
): string | undefined {
  if (schema === undefined) {
    return undefined;
  }
  if (
    typeof schema !== "string" ||
    !IDENTIFIER.test(schema) ||
    schema.length > MAX_SQL_IDENTIFIER_LENGTH
  ) {
    throw new TypeError(
      `${what}: schema must be an SQL identifier (letters, digits and _, not starting with a digit, at most ${MAX_SQL_IDENTIFIER_LENGTH} characters); got ${JSON.stringify(schema)}`,
    );
  }
  if (/^pg_/i.test(schema)) {
    throw new TypeError(
      `${what}: schema must not start with pg_, which Postgres keeps for its own schemas; got ${JSON.stringify(schema)}`,
    );
  }
  return schema.toLowerCase();
}

/**
 * The tables as statements name them: `"<schema>".<table>` in a schema, the
 * bare names without one (so a driver without a schema writes exactly what
 * it always has).
 */
export function qualifySqlCacheTables(
  tables: Record<SqlCacheTable, string>,
  schema: string | undefined,
): Record<SqlCacheTable, string> {
  if (schema === undefined) {
    return tables;
  }
  return perTable((table) => `"${schema}".${tables[table]}`);
}

/**
 * Resolves the table names: `tables[name]` when given, else
 * `<prefix><name>`. Throws a `TypeError` (naming `what`) for an unknown table
 * key, a key `allowed` does not include (Postgres has no `bus` table), a name
 * that is not an SQL identifier or is longer than 63 characters, or two
 * tables sharing a name. The prefix is validated by the caller.
 */
export function resolveSqlCacheTables(
  what: string,
  prefix: string,
  tables: Partial<Record<string, string>> | undefined,
  allowed: readonly SqlCacheTable[] = SQL_CACHE_TABLES,
): Record<SqlCacheTable, string> {
  for (const key of Object.keys(tables ?? {})) {
    if (!isTableOf(allowed, key)) {
      throw new TypeError(
        isTableOf(SQL_CACHE_TABLES, key)
          ? `${what}: tables.${key} is not a table this driver has (${allowed.join(", ")})`
          : `${what}: tables.${key} is not a table name (${allowed.join(", ")})`,
      );
    }
  }
  const seen = new Map<string, SqlCacheTable>();
  return perTable((table) => {
    const given = tables?.[table];
    const name = given ?? `${prefix}${table}`;
    if (
      given !== undefined &&
      (typeof given !== "string" ||
        !IDENTIFIER.test(given) ||
        given.length > MAX_SQL_IDENTIFIER_LENGTH)
    ) {
      throw new TypeError(
        `${what}: tables.${table} must be an SQL identifier (letters, digits and _, not starting with a digit, at most ${MAX_SQL_IDENTIFIER_LENGTH} characters); got ${JSON.stringify(given)}`,
      );
    }
    // Only the tables this driver has can clash (Postgres never makes `bus`).
    if (allowed.includes(table)) {
      const clash = seen.get(name.toLowerCase());
      if (clash !== undefined) {
        throw new TypeError(
          `${what}: tables ${clash} and ${table} would both be ${JSON.stringify(name)}`,
        );
      }
      seen.set(name.toLowerCase(), table);
    }
    return name;
  });
}

/**
 * An index's name for `table`: `ix_<table>_<suffix>`, or, when that would
 * pass 63 characters, the table name cut short plus 8 hex characters of its
 * hash — still unique per table, and within every engine's limit.
 */
export function sqlCacheIndexName(table: string, suffix: string): string {
  const name = `ix_${table}_${suffix}`;
  if (name.length <= MAX_SQL_IDENTIFIER_LENGTH) {
    return name;
  }
  const hash = Bun.hash(table).toString(16).padStart(16, "0").slice(0, 8);
  const room = MAX_SQL_IDENTIFIER_LENGTH - `ix__${hash}_${suffix}`.length;
  return `ix_${table.slice(0, room)}_${hash}_${suffix}`;
}

/**
 * What identifies one store across processes, for the names derived from it
 * (Postgres's `LISTEN` channel and advisory-lock keys): its entries, tags,
 * stamps and locks tables, as statements name them (`qualifySqlCacheTables`),
 * so a schema takes part. Two drivers on the same tables agree on it; two on
 * different tables, or on the same names in different schemas, never
 * collide on it. Without a schema it is what it has always been, so a
 * driver of an earlier version shares the channel.
 */
export function sqlCacheStoreKey(
  tables: Record<SqlCacheTable, string>,
): string {
  return [tables.entries, tables.tags, tables.stamps, tables.locks].join(",");
}
