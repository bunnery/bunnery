# `@bunnery/sql` examples

Runnable examples for [`@bunnery/sql`](../../packages/sql), the SQL layer
@bunnery/jobs, @bunnery/cache and @bunnery/security share: dialects, tables
described as data and rendered to DDL, the schema sync, a Postgres schema,
collation drift, keyset cursors, connections and the MongoDB index sync.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it).

```bash
cd examples/sql
bun 01-dialects/dialects.ts        # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 02 03               # only folders 02-* and 03-*
```

**On SQLite, and on each server whose URL is set.** Every example runs on
SQLite, in a temporary file. Set any of `EXAMPLE_POSTGRES_URL`,
`EXAMPLE_MYSQL_URL`, `EXAMPLE_MARIADB_URL` and `EXAMPLE_MONGODB_URL` to run it
there too: an unset one is named in the output and skipped, and one that is
set but cannot be reached fails the example, naming the engine.
`bun scripts/setup-databases.ts --dry-run`, from the repository root, prints
the URLs of the local test servers. Every table is named
`bun_sql_example_<pid>_<engine>_…` (the Postgres schema and the MongoDB
database `bun_sql_example_<pid>`) and dropped by that exact name at the end.

### 01 — Dialects

| File | Shows |
|---|---|
| [`dialects.ts`](./01-dialects/dialects.ts) | `detectAdapter()` on each URL form, and a misspelt scheme refused with a `ConfigError` whose `details` name the scheme alone, never the password; on each engine `upsert`, `insertIgnore`, `insertMany` with `placeholder`, `jsonIn` and `jsonOut`, `isUniqueViolation`, and `dialect.transaction` committing and rolling back |

### 02 — Schemas

| File | Shows |
|---|---|
| [`create-and-sync.ts`](./02-schemas/create-and-sync.ts) | `createSchema()` run twice (repeatable on every engine, a duplicate index told apart on MySQL and MariaDB); `syncSqlSchema()`'s dry-run plan for a new version, then the sync: a column added, a new index made, the retired `ix_` index dropped, a hand-made index kept, a type change `blocking` and left until `alterColumns: true`, SQLite's index build marked `blocking`; `quoteIdentifiers` for a reserved and a mixed-case name |
| [`postgres-schema.ts`](./02-schemas/postgres-schema.ts) | A definition's `schema`: every table and index written `"<schema>".<table>`, and `qualifiedTable()`; the refusals on MySQL, MariaDB and SQLite and of a bad name; on Postgres (with its URL) the schema created, a driver's own statement through `qualifiedTable()`, and a sync that adds a column in that schema while an `audit` table in another schema keeps its columns and its `ix_` index |

### 03 — Cursors

| File | Shows |
|---|---|
| [`keyset.ts`](./03-cursors/keyset.ts) | Keyset pages over rows with tied times: `encodePageCursor()`, `decodePageCursor()` and `keysetAfter()` walking 25 events in pages of 10, oldest first and newest first, each once and in order; a cursor from another tenant, another order, another listing or one that does not decode refused with a `ConfigError` |

### 04 — Connections

| File | Shows |
|---|---|
| [`connections.ts`](./04-connections/connections.ts) | `toConnectionUrl()` from fields, `databaseFromUrl()`, a URL winning over fields and neither refused; `sqlClientOptions()` for SQLite (`adapter` and `filename`), MySQL (`allowPublicKeyRetrieval` moved out of the URL) and Postgres; `openSqlClient()` on a SQLite path and its `file:` URL; `isTransientLockError()` and `withLockRetry()` retrying a deadlock and a busy database and rethrowing a unique violation at once |
| [`collation.ts`](./04-connections/collation.ts) | `createCollationGuard()` warning once per set of tables, shared by name, with `note()` and `reset()`; on MySQL and MariaDB (with their URLs) an identifier column in `utf8mb4_general_ci` finding `ORD-1` for `ord-1`, found by `readColumns()` and `collationDrift()`, worded by `collationDriftWarning()`, left by a default sync and repaired by `alterColumns: true` |

### 05 — MongoDB

| File | Shows |
|---|---|
| [`indexes.ts`](./05-mongo/indexes.ts) | `syncMongoIndexes()` (with `EXAMPLE_MONGODB_URL`): a dry-run plan, then the defined indexes made (a TTL index with `expireAfterSeconds`), the `retired` one dropped and an operator's index kept, and a second sync with nothing to do; `loadMongoClient()` answering the `mongodb` peer's `MongoClient` |
