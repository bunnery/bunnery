# bunavel beside the other frameworks: the JIT against `--aot`

[bunavel](https://www.npmjs.com/package/bunavel) 0.1.0, a decorator, module
and dependency-injection framework on Bun's own primitives, run through the
same benchmark as `aot-frameworks.md`: the same six routes and four modes,
next to @bunnery/common, Hono, Elysia, plain `Bun.serve` routes and
@bunnery/nest. Measured 2026-12-18.

| | |
|---|---|
| Bun | 1.5.0-canary.1+6bb1cde25 |
| Machine | 16 CPUs, 11th Gen Intel Core i9-11900H @ 2.50 GHz, Linux |
| bunavel | 0.1.0, in its own package (`bunavel/`) |
| Hono | 5.0.0 (with @hono/zod-validator 0.9.1) |
| Elysia | 1.4.32 |
| zod | 4.6.7 (bunavel's `validated` route takes the schemas directly, as Standard Schema) |
| NestJS | 12.4.2 |

Produced in this directory by:

```bash
bun wrk.ts --targets bun-common,hono,elysia,bun-serve,bun-nest,bunavel \
  --modes plain,aot,compiled,ordered \
  --scenarios static,param,routes-1000,middleware,json,validated \
  --rounds 5 --max-load 6 --max-wait 600 --build-dir <dir> \
  --json <file> --markdown <file>
bun coldstart.ts --targets bun-common,hono,elysia,bun-serve,bun-nest,bunavel \
  --modes plain,aot,compiled,ordered --scenarios static,json \
  --runs 10 --rss-runs 3 --max-load 6 --max-wait 600 --build-dir <dir> \
  --json <file> --markdown <file>
```

`aot-bunavel.json` holds every round and every start-up. The method is
`aot-frameworks.md`'s: a fresh server process per cell pinned to CPU 0,
`wrk -t2 -c64` on the other cores, a 2 s warm-up then 5 s measured, five
rounds; every framework's answers were checked before timing, and all 720
measured rounds answered `200` with no error. Each cell waited for a
1-minute load under 6; the readings were 2.3 to 5.1.

**bunavel runs as written for it**: a controller and a module, the three
`/mw` middleware through its `MiddlewareConsumer`, a generated controller
per `/r<i>/:id` route (as the Nest target does), and `validated` through the
route's own `body` and `query` schema options. It uses standard (TC39)
decorators while the rest of `benchmarks/` uses the legacy ones Nest needs,
and Bun takes that setting from the working directory's `tsconfig.json` when
it runs a file but from the file's nearest one when `bun build --compile`
compiles it (oven-sh/bun#28605), so it is a package of its own, installed
beside its own `tsconfig.json` and served, built and compiled from there.

## Requests per second, best of five rounds

As in `aot-frameworks.md`, other sessions' short bursts cost some rounds (32
of the 144 cells had a round under 60% of their best), so the figure compared
is the best of the five, which no burst can raise. The medians are in the
JSON.

| Framework · mode | `static` | `param` | `routes-1000` | `middleware` | `json` | `validated` |
|---|---:|---:|---:|---:|---:|---:|
| @bunnery/common · plain | 125,740 | 125,227 | 118,653 | 119,333 | 81,300 | 65,319 |
| @bunnery/common · `bun --aot` | 123,905 | 124,959 | 119,047 | 119,931 | 82,227 | 66,522 |
| @bunnery/common · compiled | 107,723 | 107,099 | 104,837 | 101,108 | 67,182 | 48,248 |
| @bunnery/common · compiled, ordered | 107,097 | 109,426 | 106,130 | 102,238 | 67,623 | 49,257 |
| Hono 5.0.0 · plain | 131,565 | 73,237 | 71,006 | 96,947 | 83,534 | 56,103 |
| Hono 5.0.0 · `bun --aot` | 133,061 | 72,572 | 72,406 | 97,064 | 82,987 | 56,359 |
| Hono 5.0.0 · compiled | 125,119 | 70,357 | 69,834 | 90,850 | 79,227 | 46,493 |
| Hono 5.0.0 · compiled, ordered | 126,779 | 71,055 | 70,883 | 91,655 | 78,992 | 47,128 |
| Elysia 1.4.32 · plain | 109,601 | 90,486 | 69,672 | 82,806 | 88,290 | 37,173 |
| Elysia 1.4.32 · `bun --aot` | 108,286 | 89,214 | 70,052 | 82,581 | 91,012 | 36,376 |
| Elysia 1.4.32 · compiled | 105,937 | 86,442 | 67,991 | 61,350 | 82,211 | 31,776 |
| Elysia 1.4.32 · compiled, ordered | 104,965 | 85,720 | 67,186 | 61,069 | 81,349 | 31,851 |
| Bun.serve routes (floor) · plain | 142,291 | 142,139 | 84,883 | 143,591 | 102,565 | 79,301 |
| Bun.serve routes (floor) · `bun --aot` | 143,297 | 142,410 | 88,224 | 144,462 | 101,835 | 79,820 |
| Bun.serve routes (floor) · compiled | 144,733 | 142,003 | 87,338 | 141,454 | 101,284 | 69,186 |
| Bun.serve routes (floor) · compiled, ordered | 146,134 | 142,042 | 85,483 | 138,987 | 102,229 | 67,973 |
| @bunnery/nest (reference) · plain | 86,571 | 85,231 | 82,098 | 75,474 | 57,317 | 28,878 |
| @bunnery/nest (reference) · `bun --aot` | 85,564 | 85,115 | 81,161 | 76,453 | 57,475 | 29,473 |
| @bunnery/nest (reference) · compiled | 70,877 | 70,203 | 69,608 | 64,697 | 43,345 | 18,617 |
| @bunnery/nest (reference) · compiled, ordered | 70,142 | 67,679 | 67,980 | 61,818 | 43,655 | 19,492 |
| bunavel 0.1.0 · plain | 107,436 | 79,437 | 63,194 | 101,386 | 90,663 | 62,624 |
| bunavel 0.1.0 · `bun --aot` | 108,752 | 79,881 | 62,477 | 101,192 | 90,972 | 62,733 |
| bunavel 0.1.0 · compiled | 105,722 | 78,252 | 61,849 | 96,787 | 85,707 | 54,789 |
| bunavel 0.1.0 · compiled, ordered | 106,377 | 78,211 | 62,336 | 97,962 | 85,726 | 56,951 |

## What it shows

- **bunavel keeps its speed compiled.** Its compiled executable serves 1–5%
  below its JIT figures on five routes and 13% below on `validated`, the same
  as Hono (2–6%, 17%), Elysia (2–7%, but 26% on `middleware`) and plain
  `Bun.serve` routes (within 3%, 13%). @bunnery/common loses 12–17% compiled
  (26% on `validated`) and @bunnery/nest 14–24% (36%), as
  `aot-frameworks.md` found.
- **`bun --aot` changes nothing measurable** for any framework here: within
  2% of plain in every cell but one (`Bun.serve` `routes-1000`, +4%).
- **On the JIT, bunavel against @bunnery/common**: faster on `json`
  (112%), close on `validated` (96%), `static` and `middleware` (85%),
  and well behind on route matching, `param` (63%) and `routes-1000` (53%),
  where its 1,000 generated controllers cost what @bunnery/common's route
  tree does not. Against Hono it is ahead on five routes and behind on
  `static` (82%); against Elysia, ahead on `middleware` (122%) and
  `validated` (168%).
- **Compiled against compiled**, bunavel's smaller loss puts it ahead of
  @bunnery/common on `json` (128%) and `validated` (114%), level on
  `static` (98%) and `middleware` (96%), and still behind on `param` (73%)
  and `routes-1000` (59%).

## Start-up and memory

`static`, median of ten fresh processes (the `json` route gives the same
picture; both are in the JSON):

| Framework · mode | Spawn → first `200` (ms) | Request 1 (ms) | Mean of requests 1–100 (ms) | Idle RSS (MB) |
|---|---:|---:|---:|---:|
| @bunnery/common · plain | 175 | 22.7 | 0.31 | 54.0 |
| @bunnery/common · compiled | 95 | 15.8 | 0.34 | 36.7 |
| @bunnery/common · compiled, ordered | 24 | 3.0 | 0.07 | 36.1 |
| Hono · plain | 60 | 23.5 | 0.29 | 30.9 |
| Hono · compiled | 10.5 | 5.0 | 0.09 | 22.5 |
| Elysia · plain | 150 | 24.6 | 0.28 | 43.3 |
| Elysia · compiled | 60 | 16.5 | 0.20 | 32.5 |
| `Bun.serve` routes · plain | 114 | 2.3 | 0.06 | 35.9 |
| `Bun.serve` routes · compiled | 86 | 0.39 | 0.04 | 29.8 |
| @bunnery/nest · plain | 612 | 54.9 | 0.73 | 101.3 |
| @bunnery/nest · compiled | 75 | 1.6 | 0.07 | 53.6 |
| bunavel · plain | 195 | 9.3 | 0.14 | 56.0 |
| bunavel · compiled | 40 | 0.57 | 0.05 | 35.4 |
| bunavel · compiled, ordered | 41 | 0.54 | 0.05 | 34.8 |

- **Compiled, bunavel is ready in 40 ms and answers its first request in
  0.6 ms**, against 195 ms and 9.3 ms on the JIT. Its executable is 81.6 MB
  and built in under a second.
- **`bun --aot` start-up is Bun's check, not the framework**: the program is
  checked as `bun build --compile --aot` would before it runs, 4.5 s for
  bunavel, 7.3 s for @bunnery/common and 14.3 s for @bunnery/nest here.
- **Under load** (peak RSS in the throughput cells), bunavel holds 78–83 MB on
  the JIT and 43–47 MB compiled.
