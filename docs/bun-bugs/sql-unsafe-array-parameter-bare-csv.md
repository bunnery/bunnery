# A JavaScript array passed to `sql.unsafe()` reaches Postgres as bare comma-separated text

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f8`), Linux x64. Not present in 1.5.0-canary.1 (`a3eb1391`). Reported upstream on 1.3.13 (through `sql(object)`), 1.4.0 and 1.4.3; 1.4.4 and 1.4.5 were not run |
| **Status** | Closed upstream: [oven-sh/bun#39878](https://github.com/oven-sh/bun/issues/39878), as a duplicate of [#29551](https://github.com/oven-sh/bun/issues/29551), closed 2026-10-17 |
| **Fixed in** | Bun 1.4.4 (measured 2026-12-19 on 1.5.0+9749a871a: the reproduction exits 1 on 1.4.3, 0 on 1.4.4, 1.4.5 and 1.5.0). The workaround in shipped code stays until the packages' `engines.bun` starts at 1.4.4; workarounds in tests and examples went with the development floor of 1.5.0 |
| **Reproduction** | [`sql-unsafe-array-parameter-bare-csv.ts`](./sql-unsafe-array-parameter-bare-csv.ts) (needs `POSTGRES_URL`; exits 1 while present) |
| **Worked around in** | @bunnery/cache's `pgTextArray` (`lib/drivers/pg-array.ts`), used by every `text[]` parameter of `postgresDriver` |
| **Guarded by** | @bunnery/cache's `__tests__/drivers/pg-array.test.ts` (the literal) and "names an array literal must quote" in `sqlSuite.ts` (the driver) |

## What happens

```
BUG  [] => error: malformed array literal: ""
BUG  ["a"] => error: malformed array literal: "a"
BUG  ["a","b"] => error: malformed array literal: "a,b"
BUG  ["{a,b}"] => ["a","b"]
control  '{"a","b"}' => ["a","b"]
```

The array is sent as `String(value)`. The last case is the worse one: an
element that is itself an array literal is accepted and read as other values,
with no error. `int4[]` fails with "insufficient data left in message". An
array for a `json` or `jsonb` parameter is sent as JSON, correctly, on every
version.

## Why it is a bug

`node-postgres` and PGlite send the array literal for the same call (the
upstream issue's comparison), and Bun's own `sql.array()` in a tagged template
does too. A Bun with the fix answers the array given.

## What to remove once it is fixed

When the minimum Bun (`engines.bun`) is a stable release on which the
reproduction exits 0: `pgTextArray` and its test, and its calls in
@bunnery/cache's `lib/drivers/postgres.ts` and `sqlSuite.ts`, which can pass
the arrays again. The round-trip test in `sqlSuite.ts` stays.
