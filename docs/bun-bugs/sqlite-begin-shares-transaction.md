# `Bun.SQL` on SQLite runs other queries inside an open `sql.begin()` transaction

| | |
|---|---|
| **Bun** | 1.4.3, 1.4.5 and 1.5.0 (`9749a871`), Linux x64 |
| **Status** | Filed: [oven-sh/bun#51452](https://github.com/oven-sh/bun/issues/51452) |
| **Fixed in** | not yet |
| **Reproduction** | [`sqlite-begin-shares-transaction.ts`](./sqlite-begin-shares-transaction.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/sql's SQLite lock (`lib/connection/sqlite-lock.ts`), used by its dialect's transactions and by `openSqlClient`; so also @bunnery/jobs' SQL driver and @bunnery/security's `sqliteStore` on SQLite |
| **Guarded by** | @bunnery/sql's `__tests__/unit/sqliteTransaction.test.ts`, @bunnery/security's `__tests__/store/sqlite.transaction.test.ts` |

## What happens

```
outside query saw: ["in transaction"]
after rollback:    []
BUG  the outside query ran inside the transaction
```

The SQLite adapter holds one connection, and `begin()` runs `BEGIN` on it, so
every other query on that `SQL` instance shares the open transaction until it
commits or rolls back. There is no error.

## Why it is a bug

On the Postgres and MySQL adapters `begin()` reserves a connection of its own,
so a query on the instance never joins a transaction it did not open. On
SQLite the same code reads uncommitted rows and loses its writes.

## What to remove once it is fixed

When the minimum Bun (`engines.bun`) is a stable release on which the
reproduction exits 0: the lock may still be wanted for statements issued with
`unsafe` around our own `BEGIN IMMEDIATE`, so check what the fix covers before
removing `sqlite-lock.ts`; its README sentence and the skill's sql pitfall
change with it.
