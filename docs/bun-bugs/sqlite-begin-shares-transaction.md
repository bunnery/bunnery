# `Bun.SQL` on SQLite runs other queries inside an open `sql.begin()` transaction (by design)

| | |
|---|---|
| **Bun** | 1.4.3, 1.4.5 and 1.5.0 (`9749a871`), Linux x64 |
| **Status** | Intended and documented. Filed as [oven-sh/bun#51452](https://github.com/oven-sh/bun/issues/51452), closed as not planned: Bun's SQL docs say a plain query on SQLite "runs on the same connection, inside the open transaction", and its adapter and tests keep it so (written down with [#45304](https://github.com/oven-sh/bun/pull/45304), in 1.4.4; 1.4.3 behaves the same) |
| **Fixed in** | will not change |
| **Reproduction** | [`sqlite-begin-shares-transaction.ts`](./sqlite-begin-shares-transaction.ts) (exits 1 while the behaviour is present, which is expected) |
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

## Why we work around it

Bun documents it: on SQLite a second `sql.begin()` waits for the first, but a
plain query joins whatever transaction is open, because the adapter has one
connection. A caller that did not open the transaction still reads its
uncommitted rows and loses its writes with it, so @bunnery/sql makes such a
statement wait. A statement from inside the transaction runs at once, so a
callback that queries the shared client rather than its transaction never
waits for itself.

Bun's own suggestion, sending a statement that must not join through
`sql.begin()`, does not fit: the queue it relies on is new in 1.4.4 while
the packages support Bun 1.4.2 (measured: on 1.4.3 a second `begin()` fails
with "cannot start a transaction within a transaction", on 1.4.4 and 1.5.0
it waits), it never settles when awaited inside a `begin()`
callback, and our statements run through `unsafe`, around our own
`BEGIN IMMEDIATE`.

Bun's typings still describe `begin()` as "Reserves a connection for the
transaction", which the SQLite adapter does not do.

## What to remove

Nothing while Bun keeps this design: the lock stays.
