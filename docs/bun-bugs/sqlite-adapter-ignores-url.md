# `new SQL({ adapter: "sqlite", url })` ignores the URL and opens `:memory:`

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f8`), Linux x64. Not present in 1.5.0-canary.1 (`a3eb1391`). The releases between were not run |
| **Status** | Found upstream already: [oven-sh/bun#38427](https://github.com/oven-sh/bun/pull/38427) describes it (closed) |
| **Fixed in** | Bun 1.4.4 (measured 2026-12-19 on 1.5.0+9749a871a: the reproduction exits 1 on 1.4.3, 0 on 1.4.4, 1.4.5 and 1.5.0). The workaround in shipped code stays until the packages' `engines.bun` starts at 1.4.4; workarounds in tests and examples went with the development floor of 1.5.0 |
| **Reproduction** | [`sqlite-adapter-ignores-url.ts`](./sqlite-adapter-ignores-url.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/sql's `sqlClientOptions` (`lib/connection/connection.ts`), which passes `filename` beside `url`; so also @bunnery/security's `sqliteStore` and @bunnery/auth's `bunSqlAdapter`, which open their clients through it. @bunnery/jobs' SQL driver has always passed `filename` |
| **Guarded by** | @bunnery/sql's `__tests__/unit/sqliteClient.test.ts`, on Bun 1.4.2 |

## What happens

```
BUG  { adapter, url } creates the file: false
control  { url } creates the file: true
control  { adapter, filename } creates the file: true
```

The client reports `options.filename` as `:memory:`. There is no error: the
statements succeed, and the data is gone when the client closes.

## Why it is a bug

`url` names the database, and without `adapter` it is honoured. Naming the
adapter is what a bare path needs, since Bun reads one as a Postgres URL.

## What to remove once it is fixed

When the minimum Bun (`engines.bun`) is a stable release on which the
reproduction exits 0: the `filename` field of `sqlClientOptions`'s answer and
its README sentence.
