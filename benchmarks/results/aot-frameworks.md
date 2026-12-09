# @bunnery/common, Elysia and Hono under Bun's `--aot`

Measured 2026-12-09 on one machine: an 11th Gen Intel Core i9-11900H
(16 threads), Linux 7.0.0 x86_64, Bun **1.4.6-canary.1+b05d24ecf**.

| Package | Version |
|---|---|
| @bunnery/common, @bunnery/nest | the repository at develop 3ac77c6c (4.0.0) |
| Hono | 5.0.0 (npm `latest`), validation through `@hono/zod-validator` 0.9.1 |
| Elysia | 1.4.32 (npm `latest`), validation through its own `t` |
| zod | 4.6.7 (@bunnery/common, @bunnery/nest, Hono and Bun.serve's validated route) |
| NestJS | 12.4.2 (the repository's lock) |

Produced by `bun wrk.ts` in this directory:

```bash
bun wrk.ts --targets bun-common,hono,elysia,bun-nest,bun-serve \
  --modes plain,aot,compiled \
  --scenarios static,param,routes-1000,middleware,json,validated \
  --rounds 5 --duration 5 --warmup 2 --max-load 6 --max-wait 600 \
  --build-dir <dir> --markdown <file> --json results/aot-frameworks.json
```

## Method

- **Three modes per framework.** `plain` is `bun <entry>`, the control.
  `aot` is `bun --aot <entry>`: Bun checks the program as `bun build
  --compile` does, then runs it with built-in objects read-only (still on the
  JIT). `compiled` is an executable from `bun build --compile --aot
  --compile-in-place`, the program compiled to machine code at build time,
  built once per framework before the rounds. Every framework is compiled with
  the same flags.
- **Each framework is its own program** (`scenarios/targets/<target>.ts`), so
  `--aot` checks and compiles one framework at a time, never another's code.
- **One fresh server process per cell** (framework × mode × scenario × round),
  pinned to CPU 0, with `wrk -t2 -c64` on the other 15 cores: a 2 s warm-up,
  then 5 s measured. Five rounds, interleaved (every cell once, then again);
  the figure is the median of the five, and the spread is (max − min) /
  median.
- **Every answer is checked before timing**: status and body for each
  scenario, and for `validated` four invalid requests (a non-numeric and an
  out-of-range `limit`, an empty `name`, a fractional `age`) that must be
  refused with a 4xx. Every framework passed every check in every mode.
- **Load.** Other sessions share this machine. Each cell waited for the
  1-minute load to fall under 6 before starting (at most 600 s); the load
  is recorded at the start and the end of each cell (table below). The
  benchmark's own server and wrk account for about 3 of it. No cell started
  over 6; the highest reading at any cell's start or end was 6.2. (The run
  began at a load of 26, from other sessions; the first cell waited for it
  to fall.) An earlier run that went through a load of 40 was stopped and
  discarded.
- **What every framework does in each scenario** is the same work, as
  `scenarios/servers.ts` lists. @bunnery/common runs with its defaults
  (query, cookie and body parsing on) except `retainBuffer: false`, which no
  other framework does either.

| Scenario | Request |
|---|---|
| `static` | `GET /static` |
| `param` | `GET /user/42`, with the 1,000 `/r<i>/:id` routes also registered |
| `routes-1000` | `GET /r999/7`, the last of 1,000 param routes |
| `middleware` | `GET /mw/hit` behind three middleware |
| `json` | `POST /json {"n":7}`, a JSON reply |
| `validated` | `POST /validated/42?limit=10 {"name":"ada","age":36}`: the JSON body (`name` 1-64 characters, `age` an integer 0-150) and the query (`limit` an integer 1-100, coerced from the string) checked by the framework's own validation, a JSON reply built from the parsed values |

### Which modes each framework ran in

| Framework | plain | `bun --aot` | `bun build --compile --aot` |
|---|---|---|---|
| @bunnery/common | yes | yes (one build warning: a regular expression in `@bunnery/contract` whose pattern is not a constant) | **only with a workaround**: built normally, the executable fails at start-up (`Cannot load '…/@routejs/router/src/route.mjs': this executable can't load a module from a dynamic path`). It runs with `--compile-in-place` and `@routejs/router`'s `src/route.mjs` named as a second entry point, which every row below was built with. bunnery/bunnery#1081 (with a likely fix); the Bun side, where the error's own advice does not work without `--compile-in-place`, is oven-sh/bun#50315 |
| @bunnery/nest | yes | yes (a build warning: `@nestjs/core/helpers/assert-enhancer.js` not resolvable) | the same as @bunnery/common, for the same reason |
| Hono 5.0.0 | yes | yes | yes |
| Elysia 1.4.32 | yes | yes | yes |
| Bun.serve | yes | yes | yes |
| Elysia 2.0.0-rc.7 | yes | yes | yes (smoke-tested only, not in the timed run; it takes a route's hook before its handler) |

## Requests per second (median)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 121,199 | 122,639 | **118,172** | 116,171 | 79,715 | 62,331 |
| bun-common (BunHttpAdapter) · aot | 121,133 | 120,603 | 117,463 | 116,192 | 79,841 | 63,796 |
| bun-common (BunHttpAdapter) · compiled | 105,054 | 104,343 | 103,665 | 99,578 | 63,579 | 47,426 |
| Hono · plain | 131,962 | 74,281 | 72,897 | 96,432 | 82,898 | 56,010 |
| Hono · aot | 131,005 | 74,602 | 73,509 | 96,241 | 83,282 | 54,574 |
| Hono · compiled | 126,312 | 71,023 | 69,233 | 91,267 | 77,550 | 46,665 |
| Elysia 1.4 · plain | 109,776 | 83,856 | 65,455 | 80,160 | 86,697 | 36,643 |
| Elysia 1.4 · aot | 108,766 | 86,042 | 65,308 | 80,289 | 86,880 | 36,189 |
| Elysia 1.4 · compiled | 105,920 | 82,804 | 63,062 | 58,657 | 79,786 | 31,977 |
| bun-nest (Nest 12) · plain | 82,113 | 83,103 | 79,508 | 74,625 | 54,023 | 27,364 |
| bun-nest (Nest 12) · aot | 82,683 | 81,742 | 80,240 | 74,343 | 53,173 | 27,843 |
| bun-nest (Nest 12) · compiled | 71,632 | 69,455 | 67,638 | 63,324 | 40,517 | 17,256 |
| Bun.serve routes (floor) · plain | 146,342 | 143,683 | 86,541 | **146,142** | **100,766** | 76,932 |
| Bun.serve routes (floor) · aot | 146,047 | 142,401 | 86,653 | 145,413 | 100,755 | **77,097** |
| Bun.serve routes (floor) · compiled | **147,976** | **144,663** | 87,024 | 138,443 | 99,082 | 67,603 |

## Spread across rounds ((max − min) / median)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 5.7% | 4.2% | 11.3% | 12.1% | 29.7% | 5.9% |
| bun-common (BunHttpAdapter) · aot | 7.5% | 6.6% | 3.6% | 8.5% | 3.0% | 7.5% |
| bun-common (BunHttpAdapter) · compiled | 10.7% | 14.3% | 4.6% | 4.2% | 6.0% | 3.7% |
| Hono · plain | 15.3% | 5.3% | 2.4% | 12.4% | 38.3% | 79.9% |
| Hono · aot | 44.9% | 4.0% | 10.0% | 7.5% | 4.5% | 3.9% |
| Hono · compiled | 69.1% | 78.9% | 18.9% | 10.3% | 11.5% | 3.6% |
| Elysia 1.4 · plain | 66.9% | 82.3% | 14.7% | 11.3% | 8.4% | 16.5% |
| Elysia 1.4 · aot | 11.3% | 2.7% | 3.4% | 19.1% | 19.2% | 8.5% |
| Elysia 1.4 · compiled | 2.0% | 10.1% | 9.3% | 12.6% | 45.7% | 72.3% |
| bun-nest (Nest 12) · plain | 17.8% | 9.6% | 51.3% | 47.3% | 55.8% | 42.5% |
| bun-nest (Nest 12) · aot | 1.4% | 3.5% | 2.4% | 2.1% | 5.3% | 4.1% |
| bun-nest (Nest 12) · compiled | 5.2% | 3.4% | 1.5% | 3.2% | 1.8% | 1.5% |
| Bun.serve routes (floor) · plain | 7.5% | 2.3% | 0.7% | 5.2% | 2.6% | 3.0% |
| Bun.serve routes (floor) · aot | 7.6% | 3.2% | 1.3% | 3.8% | 9.3% | 1.7% |
| Bun.serve routes (floor) · compiled | 76.1% | 64.5% | 1.4% | 8.5% | 3.5% | 1.4% |

## Relative to the fastest in each scenario

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 82% | 85% | 100% | 79% | 79% | 81% |
| bun-common (BunHttpAdapter) · aot | 82% | 83% | 99% | 80% | 79% | 83% |
| bun-common (BunHttpAdapter) · compiled | 71% | 72% | 88% | 68% | 63% | 62% |
| Hono · plain | 89% | 51% | 62% | 66% | 82% | 73% |
| Hono · aot | 89% | 52% | 62% | 66% | 83% | 71% |
| Hono · compiled | 85% | 49% | 59% | 62% | 77% | 61% |
| Elysia 1.4 · plain | 74% | 58% | 55% | 55% | 86% | 48% |
| Elysia 1.4 · aot | 74% | 59% | 55% | 55% | 86% | 47% |
| Elysia 1.4 · compiled | 72% | 57% | 53% | 40% | 79% | 41% |
| bun-nest (Nest 12) · plain | 55% | 57% | 67% | 51% | 54% | 35% |
| bun-nest (Nest 12) · aot | 56% | 57% | 68% | 51% | 53% | 36% |
| bun-nest (Nest 12) · compiled | 48% | 48% | 57% | 43% | 40% | 22% |
| Bun.serve routes (floor) · plain | 99% | 99% | 73% | 100% | 100% | 100% |
| Bun.serve routes (floor) · aot | 99% | 98% | 73% | 100% | 100% | 100% |
| Bun.serve routes (floor) · compiled | 100% | 100% | 74% | 95% | 98% | 88% |

## Latency p50 / p99 (ms, median of rounds)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 0.51 / 0.98 | 0.50 / 1.00 | 0.52 / 0.97 | 0.53 / 1.02 | 0.77 / 1.48 | 0.98 / 1.75 |
| bun-common (BunHttpAdapter) · aot | 0.51 / 0.97 | 0.51 / 0.99 | 0.52 / 0.97 | 0.53 / 0.99 | 0.76 / 1.35 | 0.96 / 1.77 |
| bun-common (BunHttpAdapter) · compiled | 0.59 / 1.14 | 0.59 / 1.21 | 0.59 / 1.14 | 0.61 / 1.20 | 0.97 / 1.71 | 1.30 / 2.20 |
| Hono · plain | 0.46 / 1.02 | 0.81 / 1.51 | 0.82 / 1.55 | 0.63 / 1.22 | 0.74 / 1.37 | 1.09 / 1.91 |
| Hono · aot | 0.47 / 0.96 | 0.80 / 1.51 | 0.82 / 1.56 | 0.64 / 1.18 | 0.74 / 1.29 | 1.10 / 1.94 |
| Hono · compiled | 0.49 / 0.87 | 0.86 / 1.46 | 0.87 / 1.48 | 0.68 / 1.15 | 0.79 / 1.33 | 1.33 / 2.02 |
| Elysia 1.4 · plain | 0.57 / 0.98 | 0.72 / 1.28 | 0.95 / 1.46 | 0.77 / 1.35 | 0.71 / 1.20 | 1.68 / 2.55 |
| Elysia 1.4 · aot | 0.57 / 1.01 | 0.72 / 1.17 | 0.95 / 1.54 | 0.77 / 1.39 | 0.71 / 1.26 | 1.69 / 2.53 |
| Elysia 1.4 · compiled | 0.59 / 0.99 | 0.75 / 1.24 | 0.99 / 1.59 | 1.04 / 1.69 | 0.77 / 1.27 | 1.94 / 2.74 |
| bun-nest (Nest 12) · plain | 0.74 / 1.82 | 0.73 / 1.79 | 0.76 / 1.83 | 0.81 / 2.23 | 1.14 / 2.34 | 2.22 / 4.08 |
| bun-nest (Nest 12) · aot | 0.73 / 1.82 | 0.74 / 1.83 | 0.76 / 1.83 | 0.81 / 2.23 | 1.13 / 2.38 | 2.19 / 3.98 |
| bun-nest (Nest 12) · compiled | 0.86 / 1.59 | 0.88 / 1.65 | 0.91 / 1.73 | 0.97 / 2.02 | 1.52 / 2.40 | 3.58 / 5.07 |
| Bun.serve routes (floor) · plain | 0.42 / 0.85 | 0.42 / 0.86 | 0.72 / 1.15 | 0.42 / 0.85 | 0.61 / 1.06 | 0.80 / 1.28 |
| Bun.serve routes (floor) · aot | 0.42 / 0.85 | 0.43 / 0.86 | 0.72 / 1.12 | 0.42 / 0.85 | 0.61 / 1.06 | 0.80 / 1.28 |
| Bun.serve routes (floor) · compiled | 0.42 / 0.84 | 0.42 / 0.85 | 0.72 / 1.15 | 0.45 / 0.85 | 0.63 / 1.05 | 0.92 / 1.44 |

## 1-minute load at the start → end of each cell (highest across rounds)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 5.9 → 5.6 | 5.6 → 5.4 | 5.4 → 5.1 | 5.1 → 5.1 | 5.1 → 5.2 | 5.2 → 5.1 |
| bun-common (BunHttpAdapter) · aot | 5.1 → 4.6 | 4.6 → 4.3 | 4.3 → 4.1 | 4.1 → 4.0 | 4.0 → 4.0 | 4.0 → 4.0 |
| bun-common (BunHttpAdapter) · compiled | 4.0 → 3.8 | 3.8 → 3.8 | 3.8 → 3.8 | 3.8 → 3.6 | 3.6 → 3.5 | 3.5 → 3.4 |
| Hono · plain | 3.4 → 3.7 | 3.7 → 3.7 | 3.7 → 3.7 | 3.7 → 3.7 | 3.7 → 3.7 | 3.7 → 3.7 |
| Hono · aot | 3.7 → 3.9 | 3.9 → 3.8 | 3.8 → 3.7 | 3.7 → 3.8 | 3.8 → 3.8 | 3.8 → 3.9 |
| Hono · compiled | 3.9 → 4.4 | 4.4 → 4.7 | 4.7 → 4.6 | 4.6 → 4.5 | 4.5 → 4.5 | 4.5 → 4.3 |
| Elysia 1.4 · plain | 4.3 → 4.2 | 4.2 → 4.7 | 4.7 → 4.5 | 4.5 → 4.5 | 4.5 → 4.4 | 4.4 → 4.7 |
| Elysia 1.4 · aot | 4.7 → 6.0 | 6.0 → 5.4 | 5.4 → 5.7 | 5.7 → 5.3 | 5.3 → 5.4 | 5.4 → 4.8 |
| Elysia 1.4 · compiled | 4.8 → 4.7 | 4.7 → 4.4 | 4.4 → 4.3 | 4.3 → 4.3 | 4.3 → 5.5 | 5.5 → 6.2 |
| bun-nest (Nest 12) · plain | 5.7 → 5.7 | 5.7 → 5.6 | 5.6 → 5.7 | 5.7 → 6.0 | 6.0 → 6.0 | 5.7 → 6.2 |
| bun-nest (Nest 12) · aot | 5.9 → 5.6 | 5.6 → 5.7 | 5.7 → 5.2 | 5.2 → 4.6 | 4.6 → 3.9 | 3.9 → 3.6 |
| bun-nest (Nest 12) · compiled | 3.6 → 3.5 | 3.5 → 3.4 | 3.4 → 3.3 | 3.3 → 3.1 | 3.1 → 3.0 | 3.0 → 3.0 |
| Bun.serve routes (floor) · plain | 3.0 → 3.1 | 3.1 → 3.0 | 3.0 → 3.0 | 3.0 → 3.0 | 3.0 → 3.0 | 3.0 → 3.1 |
| Bun.serve routes (floor) · aot | 3.1 → 3.1 | 3.1 → 3.2 | 3.2 → 3.1 | 3.1 → 3.2 | 3.2 → 3.1 | 3.1 → 3.2 |
| Bun.serve routes (floor) · compiled | 3.2 → 3.3 | 3.3 → 3.4 | 3.4 → 3.5 | 3.5 → 3.6 | 3.6 → 3.6 | 3.6 → 3.7 |

## Compiled executables (`bun build --compile --aot --compile-in-place`)

| Target | Build | Size |
|---|---:|---:|
| bun-common (BunHttpAdapter) | 2.7 s | 87.2 MB |
| Hono | 0.9 s | 77.3 MB |
| Elysia 1.4 | 1.6 s | 83.1 MB |
| bun-nest (Nest 12) | 2.8 s | 98.4 MB |
| Bun.serve routes (floor) | 0.5 s | 77.0 MB |

## Reading

**`bun --aot` (run mode) changes nothing measurable.** Every framework's
figures under `bun --aot` are within ±3% of `plain` in every scenario
(@bunnery/common −1.7% to +2.4%, Hono −2.6% to +0.8%, Elysia −1.2% to +2.6%),
inside the spread between rounds. That fits what the mode is: a build-time
check and read-only built-ins, still running on the JIT.

**The compiled executables are slower than the JIT for every framework.**
Against `plain`, `bun build --compile --aot` measured:

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| @bunnery/common | −13% | −15% | −12% | −14% | −20% | −24% |
| Hono | −4% | −4% | −5% | −5% | −7% | −17% |
| Elysia 1.4 | −4% | −1% | −4% | −27% | −8% | −13% |
| @bunnery/nest | −13% | −16% | −15% | −15% | −25% | −37% |
| Bun.serve | +1% | +1% | +1% | −5% | −2% | −12% |

So on this build the machine-code executable is a deployment shape (one
file, a checked program), not a speed-up, and @bunnery/common loses more to
it than Hono or Elysia do. The likely reason, from `bun build --aot
--explain` (not proven by a measurement): its worst-ranked slow path is a
shape change, `delete this.options.status` and `delete
this.options.statusText` in `BunResponse` (`lib/BunResponse.ts`, around line
2823), which the report says slows about 295 lines of `BunRequest`, and the
same fix is suggested at `delete result.trustProxy` /
`delete result.clientIpHeader` in `BunHttpAdapter` (around line 1612).
Whether `--compile-in-place` itself costs anything was not measured; every
framework was built with it.

**@bunnery/common against Hono and Elysia**, median req/s, same mode:

| Mode | Rival | static | param | routes-1000 | middleware | json | validated |
|---|---|---:|---:|---:|---:|---:|---:|
| plain | Hono | −8% | +65% | +62% | +20% | −4% | +11% |
| plain | Elysia | +10% | +46% | +81% | +45% | −8% | +70% |
| `bun --aot` | Hono | −8% | +62% | +60% | +21% | −4% | +17% |
| `bun --aot` | Elysia | +11% | +40% | +80% | +45% | −8% | +76% |
| compiled | Hono | −17% | +47% | +50% | +9% | −18% | +2% |
| compiled | Elysia | −1% | +26% | +64% | +70% | −20% | +48% |

- **Ahead**: on routing with a parameter (`param`, `routes-1000`) by 40% to
  81% on the JIT (plain and `--aot`) and 26% to 64% compiled, and behind
  three middleware by 9% to 70%. On the
  validated route it is ahead of Hono by 11% (plain) and 17% (`--aot`), and
  ahead of Elysia by 70% to 76%; compiled, its lead over Hono shrinks to 2%,
  inside the spread.
- **Behind**: Hono on `static` (−8% on the JIT, −17% compiled) and both
  rivals on `json` (−4% to −8% on the JIT, −18% to −20% compiled). A CPU
  profile of `POST /json` (plain, under `--cpu-prof`, which slows every
  framework several times, so as a pointer only) puts @bunnery/common's own
  time in reading request headers (`BunRequest.headersObj`, which makes Bun
  build the `Headers` object, about 5% of samples), splitting the URL
  (`splitRequestUrl`, about 5%) and resolving the body-parse configuration
  (`resolveBodyParseConfig` and `#contentLength`, about 8% inclusive); Hono's
  `c.req.json()` calls `request.json()` and reads no header. Likely, not
  proven: the extra header and configuration work per request is the gap.
- **The spread is uneven.** Most cells moved under 15% between rounds, but a
  few had one slow round (Hono plain `validated` 80%, Elysia plain `param`
  82%, Bun.serve compiled `static` 76%, @bunnery/nest plain `routes-1000`
  51%): a single round several times slower than the other four, in no
  pattern by framework or mode. The median discards it; a difference of a
  few percent between two cells is not a result here, whatever the table
  says.
- Bun.serve's own `routes` stay ahead of every framework except on
  `routes-1000`, where @bunnery/common is 36% faster on the JIT.

### What the site can say, and what it cannot

It **can** say, citing this page and its versions: @bunnery/common runs under
`bun --aot` at the same speed as without it; under `bun --aot` it served
parameter routes 60-62% faster than Hono 5.0.0 and 40-80% faster than Elysia
1.4.32, three middleware 21% and 45% faster, and a route validating its body
and query with zod 17% faster than Hono with `@hono/zod-validator` and 76%
faster than Elysia with `t`, on one 16-thread machine, one server core.

It **cannot** say that `--aot` makes bunnery faster (it does not, in either
mode), that bunnery is faster across the board (Hono is faster on a static
route, and both rivals on a plain JSON body), or anything about compiled
executables beyond "runs, with a workaround, slower than the JIT", until
bunnery/bunnery#1081 is fixed and the compiled rows are measured again.
