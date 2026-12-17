# `Bun.SQL` on SQLite reports `count: 0` for an `INSERT … SELECT` that wrote rows

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f8`), Linux x64. Not present in 1.5.0-canary.1 (`a3eb1391`). The releases between were not run |
| **Status** | Found upstream already: [oven-sh/bun#30811](https://github.com/oven-sh/bun/issues/30811) (closed) |
| **Reproduction** | [`sqlite-insert-select-count-zero.ts`](./sqlite-insert-select-count-zero.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/security's `rollup` (`lib/store/sql.ts`), which reads `changes()`; @bunnery/jobs' `#insertLogLine` (`lib/drivers/sql/sql-driver.ts`), which counts `RETURNING` rows |
| **Guarded by** | @bunnery/security's store conformance kit, "a rollup counts each bucket once, closed buckets only, and a late row is carried up", on Bun 1.4.2 |

## What happens

```
control  INSERT … VALUES: count 2, changes() 2
BUG  INSERT … SELECT: count 0, changes() 2
```

The rows are written; only the count is wrong. A write that starts with `WITH`
is miscounted the same way. `UPDATE` and `DELETE` with a subquery are counted
correctly.

## What to remove once it is fixed

When the minimum Bun (`engines.bun`) is a stable release on which the
reproduction exits 0: the `changes()` branch of `rollup`, and the comment on
`#insertLogLine`.
