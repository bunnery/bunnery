# Bun's Postgres client keeps a statement's plan after a schema change alters its rows

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f8`) and 1.4.3, Linux x64. Not present in 1.4.4, 1.4.5 or 1.5.0 (`9749a871`) |
| **Status** | Closed upstream: [oven-sh/bun#29484](https://github.com/oven-sh/bun/issues/29484), closed 2026-10-17; ours is [bunnery/bunnery#1464](https://github.com/bunnery/bunnery/issues/1464) |
| **Fixed in** | Bun 1.4.4 (measured 2026-12-30: the reproduction exits 1 on 1.4.2 and 1.4.3, 0 on 1.4.4, 1.4.5 and 1.5.0). The workaround in shipped code stays until the packages' `engines.bun` starts at 1.4.4 |
| **Reproduction** | [`postgres-stale-plan-after-ddl.ts`](./postgres-stale-plan-after-ddl.ts) (needs `POSTGRES_URL`; exits 1 while present) |
| **Worked around in** | @bunnery/jobs' `SqlDriver#renewClient` (`lib/drivers/sql/sql-driver.ts`, the decision in `lib/drivers/sql/stalePlans.ts`, the LISTEN channels moved by `Arrivals.rebind`), and @bunnery/security's SQL store's `syncSchema` (`lib/store/sql.ts`, `lib/store/stalePlans.ts`) |
| **Guarded by** | @bunnery/jobs' `__tests__/sql-stale-plans.test.ts` and `sql-attempt-resets.test.ts` (postgres), and @bunnery/security's `__tests__/store/stalePlans.test.ts`, each failing on 1.4.2 without the workaround |

## What happens

```
before   {"id":1}
BUG after 1  error: cached plan must not change result type
BUG after 2  error: cached plan must not change result type
```

Bun prepares each statement once per connection and keeps it. Once DDL
changes the rows a prepared statement returns (a column added to a table it
reads with `SELECT *` or `RETURNING *`, or a column's type changed under an
explicit column list), Postgres refuses the old statement with SQLSTATE
`0A000`. Bun neither drops the statement nor prepares it again, so that
query fails on that connection for as long as the client lives. `DISCARD
PLANS` does not help; `DEALLOCATE ALL` turns the error into `prepared
statement "…" does not exist`.

## Why it is a bug

A fresh parse of the same text answers. `postgres` (postgres.js) and
`node-postgres` drop the statement and prepare it again, and Bun 1.4.4 does
the same.

## The workaround

After a schema sync that applied an `add-column` or `alter-column` change on
Postgres, under Bun before 1.4.4, the driver or store opens a fresh client
and closes the old one once its queries finish. A client the caller passed
(@bunnery/jobs' `sql` option) cannot be reopened, so the driver logs a warning
instead. Other processes on the same database are out of reach: they keep
their stale statements until they reconnect. @bunnery/cache is not affected,
since its sync never retypes a column and no read of it selects `*` from its
tables.

## What to remove once it is fixed

When the minimum Bun (`engines.bun`) is 1.4.4 or later: both `stalePlans.ts`
modules and their tests, `SqlDriver#renewClient` with `#openClient`,
`#retiring` and `#warnedStalePlans`, `Arrivals.rebind`, and the renewal in
@bunnery/security's `syncSchema`. `sql-attempt-resets.test.ts` stays.
