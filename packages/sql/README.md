# @bunnery/sql

> Formerly `@kingsleyweb/bun-sql` (3.x and earlier).

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/sql/).

The SQL layer @bunnery/jobs, @bunnery/cache and @bunnery/security share: what differs
between Postgres, MySQL, MariaDB and SQLite, table and index definitions
rendered to DDL, a schema sync that changes only what cannot stall a running
service unless asked, connection helpers, opaque keyset page cursors, and a
MongoDB index sync.

It is not an ORM. A driver keeps its own tables and statements; @bunnery/sql
answers the questions every driver otherwise answers again, slightly
differently each time: which placeholder, which JSON type, how to upsert,
whether `CREATE INDEX` takes `IF NOT EXISTS`, which index a sync may drop.

The code comes from @bunnery/jobs' SQL driver and @bunnery/cache's connection helpers,
gathered here so that they and @bunnery/security's SQL stores share one
implementation.
@bunnery/jobs and @bunnery/cache run on it. @bunnery/jobs' dialect is @bunnery/sql's plus the job
queue's claim members, and @bunnery/cache uses its connection helpers and its
schema sync; each throws its own error class through the `configError` seam.

## Contents

- [Requirements](#requirements)
- [Entry points](#entry-points)
- [Dialects](#dialects)
- [Schemas](#schemas)
- [Schema sync](#schema-sync)
- [Keyset cursors](#keyset-cursors)
- [Connections](#connections)
- [MongoDB indexes](#mongodb-indexes)
- [Errors](#errors)
- [Testing](#testing)

## Requirements

Bun 1.4.2 or later; Bun only, since the connection helpers open `bun`'s
`SQL` client. Its one runtime dependency is `@bunnery/common` (for
`ConfigError` and `Mutex`). `mongodb` is an optional peer, needed only by
`loadMongoClient`.

```bash
bun add @bunnery/sql
```

## Entry points

Every area is a subpath of its own, and the root re-exports them all. The
package declares `sideEffects: false` (proved by
`__tests__/treeShaking.test.ts`), so a bundle keeps only what it imports.

| Import | What it holds |
|---|---|
| `@bunnery/sql` | everything below |
| `@bunnery/sql/dialect` | `dialectFor`, `detectAdapter`, `declaredCollation`; `SqlDialect`, `SqlAdapter` |
| `@bunnery/sql/schema` | `createSchema`, `renderColumn`, `renderIndex`, `renderIndexColumn`; `SchemaDefinition` and its parts |
| `@bunnery/sql/sync` | `syncSqlSchema`, `resolveSyncOptions`, `readColumns`, `compareColumn`, `collationDrift`, `collationDriftWarning`, `createCollationGuard`; `SchemaChange`, `SchemaSyncOptions` |
| `@bunnery/sql/cursor` | `encodePageCursor`, `decodePageCursor`, `keysetAfter` |
| `@bunnery/sql/connection` | `openSqlClient`, `sqlClientOptions`, `resolveConnectionUrl`, `toConnectionUrl`, `takeBooleanParam`, `databaseFromUrl`, `isTransientLockError`, `isPublicKeyRetrievalRefusal`, `withLockRetry` |
| `@bunnery/sql/mongo` | `syncMongoIndexes`, `loadMongoClient` |

## Dialects

`dialectFor(adapter)` answers one engine's way of doing everything engines
disagree about. `detectAdapter(url)` reads the engine from a URL
(`postgres:`, `postgresql:`, `mysql:`, `mariadb:`, `sqlite:`, `file:`, a
path or `:memory:`). Any other URL is refused with a `ConfigError` that names
its scheme alone (`details.scheme`, such as `"postgress:"`), never the rest of
the URL, so a typo in a scheme does not put the URL's password in a log.

```ts
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";

const dialect = dialectFor(detectAdapter(url));
await sql.unsafe(dialect.upsert("settings", ["k", "v"], ["k"], ["v"]), ["theme", "dark"]);
```

Among its members:

- **Types**: `idType` (an identifier compared exactly, code-point ordered on
  every engine), `nameType` (the same, unbounded), `timeType`, `serialType`,
  `longTextType`, `jsonType` (a document stored and read whole),
  `documentType` (one the engine may look inside: `JSONB` on Postgres) and
  `inetType` (`INET` on Postgres, `null` elsewhere).
- **Statements**: `insertIgnore`, `insertIgnoreMany`, `insertMany`,
  `insertFromJson` (Postgres: a whole batch as one parameter), `upsert` and
  the parts of a merge (`upsertAlias`, `upsertOnConflict`, `upsertIncoming`),
  `greatest`, `least`, `limitedIdSubquery`, `notifyingInsert`.
- **JSON**: `jsonIn` and `jsonOut` (each value encoded once and decoded
  exactly once, whatever the client hands back; `jsonOut` answers a
  `JsonValue`, or its fallback for an empty cell, for a reader to check),
  `jsonParameter`, `jsonSetInteger`, `jsonInteger`, `jsonSetValues`,
  `jsonOrBit`.
- **DDL**: `addColumn`, `alterColumnType(s)`, `dropIndex`, `partialIndex`,
  `concurrentIndex`, `describeColumns`, `describeIndexes`, `normalizeType`.
- **Behaviour**: `transaction` (READ COMMITTED with lock retries on MySQL and
  MariaDB; `BEGIN IMMEDIATE` behind a process-wide lock on SQLite, see
  [Connections](#connections)), `affectedRows`, `isUniqueViolation`, `isDuplicateIndex`, `analyze`,
  `estimatedRows`, `keysetAfter`.

The error checks (`isUniqueViolation`, `isDuplicateIndex`,
`isConcurrentCreate`, `isMissingHintedIndex`) take whatever was thrown, as
caught, and read the engine's code and message through its `cause` chain.
`keysetAfter`'s `bind` receives the values it compares: the cursor's numbers
and its id.

Each member's description in `lib/dialect/types.ts` gives the measurement
behind it.

## Schemas

A driver describes its tables as data; `createSchema` renders them, and the
sync compares the same description with the database, so the two cannot
disagree.

```ts
import { createSchema, type SchemaDefinition } from "@bunnery/sql/schema";

const definition: SchemaDefinition = {
  tables: [
    {
      name: "audit",
      primaryKey: [],
      columns: [
        { name: "seq", type: dialect.serialType, retype: false },
        { name: "tenant", type: dialect.idType, suffix: "NOT NULL" },
        { name: "at", type: dialect.timeType, suffix: "NOT NULL" },
        { name: "body", type: dialect.documentType },
      ],
    },
  ],
  indexes: [{ name: "ix_audit_tenant", table: "audit", columns: ["tenant", "at"] }],
};

for (const statement of createSchema(definition, dialect)) {
  try {
    await sql.unsafe(statement);
  } catch (error) {
    if (!dialect.isDuplicateIndex(error)) throw error; // MySQL: no IF NOT EXISTS
  }
}
```

- Every statement is repeatable: `CREATE TABLE IF NOT EXISTS`, and
  `CREATE INDEX IF NOT EXISTS` where the engine has it.
- `{ existing }` names tables that were already there, whose indexes are
  left to the sync (a plain `CREATE INDEX` on a large, busy table blocks its
  writes).
- `retype: false` exempts a column whose declared type is not what the engine
  reports back (`BIGSERIAL PRIMARY KEY` comes back as `bigint`).
- An index name or table missing, or an index on a table the definition does
  not define, throws `ConfigError`.
- **`unique: true`** on an index renders `CREATE UNIQUE INDEX`.
- **`{ quoteIdentifiers: true }`** quotes every table and column name with
  the dialect's `quote` (`"user"` on Postgres and SQLite, `` `key` `` on
  MySQL and MariaDB), for a schema whose names are reserved words or mixed
  case (`emailVerified`, which Postgres folds to `emailverified` unquoted).
  Index names stay as given. Pass the same option to the sync. Off by
  default, so existing definitions render byte for byte as before.
- **`schema`** (Postgres) puts every table in that schema: the first
  statement creates the schema when it is missing (reading `pg_namespace`
  first, so a user without the database's `CREATE` privilege can still use
  one that exists, and refusing a missing one with how to create it), and
  every table and index is written `"<schema>".<table>`. The name is an SQL
  identifier of at most 63 characters, not starting with `pg_`, and is
  written quoted, so it is used exactly as given; MySQL, MariaDB and SQLite
  refuse it with a `ConfigError` (a table there lives in the connection's
  database). Without it, nothing is qualified and the connection's
  `search_path` decides, as before. `qualifiedTable(dialect, schema, table)`
  names a table the same way in a driver's own statements.
- **No foreign keys.** A definition has none: MySQL parses an inline
  `REFERENCES` in a column suffix and ignores it, and no driver here needs
  one (#889).

## Schema sync

`createSchema` cannot change a table that exists, so a schema improvement
reaches new installs only. `syncSqlSchema` is how an existing database gets
it.

```ts
import { resolveSyncOptions, syncSqlSchema, type SyncBackend } from "@bunnery/sql/sync";

const backend: SyncBackend = {
  all: <TRow>(text: string, params: string[]) => sql.unsafe<TRow[]>(text, params),
  run: async (text: string) => {
    await sql.unsafe(text);
  },
};
const plan = await syncSqlSchema(backend, dialect, definition, resolveSyncOptions({ dryRun: true }));
```

A `SyncBackend` is two functions. `all` runs one of the sync's catalog
queries with its bind values, which are always strings (table names, a
Postgres schema), and returns the rows; the sync names their type, and Bun's
`sql.unsafe<TRow[]>` carries it. `run` runs a statement for its effect and
resolves nothing.

**Safe by default.** Adding a column, creating an index and dropping one
cannot stall a running service on Postgres (`CONCURRENTLY`), MySQL or MariaDB
(an online build), so a sync makes them. SQLite's index build locks out
writers, so its `create-index` changes say `blocking: true`. Changing a
column's type or collation rewrites the table under a lock that blocks every
reader and writer, so it is reported `blocking: true` and applied only with
`alterColumns: true`.

| Option | Default | |
|---|---|---|
| `add` | `true` | add missing columns and indexes |
| `indexes` | `true` | drop the driver's retired indexes, rebuild a changed one |
| `alterColumns` | `false` | retype or recollate columns (blocking) |
| `dryRun` | `false` | report every change, apply none |
| `quoteIdentifiers` | `false` | quote table and column names in the statements, as `createSchema`'s option (the catalog is still read by the names as given) |

A definition with a `schema` is read from and repaired in that schema alone:
the catalog queries (`describeColumns`, `describeIndexes`, `readColumns`) take
it as their last parameter, and every statement names the table in it, so a
table of the same name elsewhere on the `search_path` is neither read nor
touched. Without one they read the schemas on the `search_path`, as before.

Every change comes back as a `SchemaChange` (`kind`, `table`, `target`,
`statement`, `reason`, `blocking`, `applied`, and `collation` for an
identifier in the wrong collation), so a dry run is a plan.

**It only drops indexes it named**: names starting `ix_`, the convention a
driver names its own indexes by. An index added by hand is never touched.
Every table the definition lists is read, so a table whose last `ix_` index
left the definition still has it dropped.
**Nor a unique index**, whatever its name: one missing is created (and
fails while the table holds duplicates), one that left the definition or
changed stays, since dropping one is a deliberate migration. A plain index
the definition now marks `unique` is rebuilt unique.
**An invalid index is rebuilt.** On Postgres a `CREATE INDEX CONCURRENTLY`
that fails (a unique build over duplicates, a deadlock, a cancelled build)
leaves the index behind, marked invalid: queries never use it, and a unique
one refuses nothing. The next sync plans a `drop-index` of it ("is invalid:
an earlier build of it failed and left it behind") and a `create-index`
("rebuilt, as its earlier build did not finish"), unique or not, neither
blocking, and a dry run shows both. Remove the duplicates first, or the
rebuild fails the same way and the following sync tries again. MySQL and
MariaDB leave nothing behind, so the next sync simply creates it.

On MySQL and MariaDB an identifier column in a case-insensitive collation is
a correctness problem, not a storage one. `collationDrift` lists such columns
from `readColumns`' result, `collationDriftWarning` words the warning, and
`createCollationGuard(name)` makes sure a process says it once per set of
tables.

## Keyset cursors

A cursor says where a walk stopped, as a value, so the next page seeks past
it instead of counting rows. It is opaque and minted by the server, bound to
its walk (a cursor from another listing, filter or order is refused), and a
bad one throws `ConfigError`, never a quiet page one.

```ts
import { decodePageCursor, encodePageCursor, keysetAfter } from "@bunnery/sql/cursor";

const next = encodePageCursor("au1.", "audit", [tenant], [last.at, last.id]);
const [at, id] = decodePageCursor(cursor, "au1.", "audit", [tenant], ["number", "string"]);

const params: (number | string)[] = [tenant];
const bind = (value: number | string) => (params.push(value), dialect.placeholder(params.length));
const rows = await sql.unsafe(
  `SELECT * FROM audit WHERE tenant = ${dialect.placeholder(1)}
     AND ${keysetAfter(dialect, bind, { columns: ["at"], values: [at], idColumn: "id", id, direction: "asc" })}
   ORDER BY at, id LIMIT 50`,
  params,
);
```

`keysetAfter` writes the seek each engine plans as an index range: a
row-value bound on Postgres and SQLite, the nested expansion on MySQL and
MariaDB.

## Connections

```ts
import { openSqlClient, withLockRetry } from "@bunnery/sql/connection";

const sql = openSqlClient("mysql", { url: process.env.DATABASE_URL }, "The audit store", { max: 10 });
await withLockRetry(() => sql.unsafe("UPDATE …"));
```

- A connection is a URL or fields (`{ connection: { host, port, user,
  password, database, tls, params, hosts } }`); a URL wins when both are given.
- **SQLite** takes every form `detectAdapter` calls SQLite: a bare path
  (`/data/app.sqlite`, `./app.sqlite`, and Windows' `C:\data\app.sqlite`,
  `C:/data/app.sqlite`, `\\server\share\app.sqlite`, `.\app.sqlite` and
  `..\app.sqlite`, read the same on every system), `sqlite://`, `file:` and
  `:memory:`. `sqlClientOptions` names the adapter for it (`{ adapter:
  "sqlite", url, filename }`), since Bun reads a URL with no scheme as
  Postgres. `filename` is the same value as `url`: with the adapter named,
  Bun 1.4.2 ignores `url` and opens an in-memory database.
- **A SQLite transaction keeps to itself.** Bun's SQLite client is one
  connection, so a transaction on it would otherwise take in every statement
  that runs while it is open. While `dialect.transaction` has one open,
  statements other callers issue through the client's `unsafe` wait until it
  commits or rolls back: they never read its uncommitted rows, and their
  writes are never rolled back with it. The transaction's own statements,
  through `tx` or the client, run at once. A client from `openSqlClient` is
  guarded from the start, any other from its first transaction. Tagged
  templates (`` sql`…` ``) are not guarded, and a transaction must not wait
  for other work that uses the same client, which is waiting for it.
- **MySQL's `allowPublicKeyRetrieval`**: Bun ignores it in a URL and honours
  it only as a client option, so `sqlClientOptions` takes the URL parameter
  out and passes it as the option. Nothing authenticates the key the server
  sends: prefer TLS in production.
- `withLockRetry` retries what every engine reports as "the timing was
  wrong" (a deadlock, a lock wait timeout, a serialization failure,
  `SQLITE_BUSY`), with jitter, for up to 12 attempts; anything else is rethrown at
  once.

## MongoDB indexes

```ts
import { syncMongoIndexes } from "@bunnery/sql/mongo";

const changes = await syncMongoIndexes(db, {
  indexes: [
    { collection: "audit", key: { tenant: 1, at: -1 } },
    { collection: "audit", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ],
  retired: [{ collection: "audit", name: "at_1" }],
});
```

MongoDB names an index after its key pattern, so one a driver no longer
defines looks exactly like one an operator added by hand. **An index is
dropped only when the `retired` list names it.** The same options as the SQL
sync apply (`alterColumns` has nothing to mean here). The database is passed
in, typed structurally (a real `Db` fits), and `collectionOptions` is checked
against what its `collection` takes; `loadMongoClient(what)` loads the
optional `mongodb` peer on first call for a caller that opens its own client,
whose `db()` answers a database the sync takes.

## Errors

An unusable argument throws @bunnery/common's `ConfigError` (`details` carries the
offending values, as JSON). Every refusing function takes a `configError` option, so a
package built on @bunnery/sql throws its own class with the same messages:

```ts
const dialect = dialectFor("mysql", {
  configError: (message, details) => new MyConfigError(message, details),
});
```

## Testing

```bash
bun run test            # the suite, in parallel
bun test --randomize    # serially, in a random order
```

SQLite always runs. The server suites read `BUN_SQL_TEST_POSTGRES_URL`,
`BUN_SQL_TEST_MYSQL_URL`, `BUN_SQL_TEST_MARIADB_URL` and
`BUN_SQL_TEST_MONGODB_URL`, falling back to @bunnery/jobs' `BUN_JOBS_TEST_*_URL`
(`bun scripts/setup-databases.ts --print-env` from the repository root). An
unset URL skips its engine visibly; a set but unreachable one fails, named.
Every table or collection a run makes is prefixed `bun_sql_test_<pid>_` and
dropped by its exact name.

## License

MIT
