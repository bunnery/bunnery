# `RedisClient#eval`/`evalsha` declare their arguments as `string | number`, though a `Uint8Array` is sent as its bytes

| | |
|---|---|
| **Bun** | `bun-types` 1.4.2 to 1.4.5 (the catalog's 1.4.3 in this repository), with Bun 1.5.0 (`9749a871`) at run time, Linux x64 |
| **Status** | A declaration gap, already fixed upstream by [oven-sh/bun#49499](https://github.com/oven-sh/bun/pull/49499) ("redis: commands take `{ buffer: true }` for binary replies", merged 2026-11-25), which typed the arguments as `RedisClient.KeyLike \| number`; nothing filed |
| **Fixed in** | `bun-types` 1.5.0 (measured 2026-12-29: the reproduction exits 1 against 1.4.3, 0 against 1.5.0) |
| **Reproduction** | [`redis-eval-args-declared-string-number.ts`](./redis-eval-args-declared-string-number.ts) (reads the `bun-types` installed beside it; with `REDIS_URL` it also runs one read-only `EVAL`; exits 1 while present) |
| **Worked around in** | @bunnery/cache's `scriptArguments` (`lib/drivers/redis.ts`), one reviewed cast |
| **Guarded by** | @bunnery/cache's Redis driver suite (`__tests__/drivers/redis.test.ts` over `redisSuite.ts`: entries of bytes, through the `SET`/`SET_MANY` scripts) |

## What happens

```
bun-types 1.4.3: eval/evalsha arguments are (string | number)[] in eval, evalsha
run time: the script saw [4,0,255,128,65] (length, then each byte: 4, 0, 255, 128, 65 is the bytes unchanged)
```

The client sends a `Uint8Array` argument to the script as those four bytes,
a zero byte and bytes above 127 included. The declarations before 1.5.0 say
only `string | number`, so `redis.eval(script, 0, bytes)` fails the type
check (TS2345).

## Why it is a bug

The declarations refuse a call the client supports and that binary values
need: a value turned into a string first would not reach the script as the
same bytes. `bun-types` 1.5.0 declares what the client does.

## What to remove once it is fixed

When the `bun-types` the packages are checked against (the root catalog,
kept near the users' floor) is 1.5.0 or later: `scriptArguments` and its
cast in `lib/drivers/redis.ts`, whose callers can pass the arguments as they
are, and its entry in the strict-types exceptions.
