# @bunnery/common, Hono and Elysia under Bun's `--aot`

Measured 2026-12-09 on one machine: an 11th Gen Intel Core i9-11900H
(16 threads), Linux 7.0.0 x86_64, Bun **1.4.6-canary.1+b05d24ecf**. This is
the third run. It replaces the second, which compiled @bunnery/common and
@bunnery/nest with a workaround. It adds start-up time, memory, the first
requests on a fresh process and an order-file build.

| Package | Version |
|---|---|
| @bunnery/common, @bunnery/nest | develop f2c745cf, with the fix for bunnery/bunnery#1081 and the request-path changes of the same release applied |
| Hono | 5.0.0, validation through `@hono/zod-validator` 0.9.1 |
| Elysia | 1.4.32, validation through its own `t` |
| zod | 4.6.7 (@bunnery/common, @bunnery/nest, Hono and Bun.serve's validated route) |
| NestJS | 12.4.2 |

Produced in this directory by:

```bash
bun wrk.ts --targets bun-common,hono,elysia,bun-serve,bun-nest \
  --modes plain,aot,compiled,ordered \
  --scenarios static,param,routes-1000,middleware,json,validated \
  --rounds 5 --max-load 6 --max-wait 600 --build-dir <dir> \
  --json <file> --markdown <file>
bun coldstart.ts --targets bun-common,hono,elysia,bun-serve,bun-nest \
  --modes plain,aot,compiled,ordered --scenarios static,json \
  --runs 10 --rss-runs 3 --max-load 6 --max-wait 600 --build-dir <dir> \
  --json <file> --markdown <file>
```

`aot-frameworks.json` holds both runs' raw figures (every round, every
start-up and the latency of each of the first 100 requests), and the second
run's median per cell under `previous`.

## Method

- **Four modes per framework.**
  - `plain` is `bun <entry>`, the control.
  - `bun --aot` is `bun --aot <entry>`. Bun checks the program as
    `bun build --compile --aot` would, then runs it on the JIT with
    built-in objects read-only.
  - `compiled` is an executable built with `bun build --compile --aot`: the
    program compiled to machine code at build time. Every framework is built
    with the same flags, and @bunnery/common and @bunnery/nest now need no
    extra entry point or `--compile-in-place`.
  - `compiled, ordered` is the same executable laid out by an order file.
    An `--aot-record-order` build serves 2 s of each scenario under wrk, then
    exits and writes which functions ran. The executable is rebuilt with
    `--aot-order=<that file>`.
- **Each framework is its own program** (`scenarios/targets/<target>.ts`), so
  `--aot` checks and compiles one framework at a time.
- **Throughput.** One fresh server process per cell (framework × mode ×
  scenario × round), pinned to CPU 0, with `wrk -t2 -c64` on the other 15
  cores: a 2 s warm-up, then 5 s measured. Five rounds, interleaved.
- **Start-up.** Ten fresh processes per cell, each timed from the spawn to
  its `READY` line and to its first `200`. Then requests 1 to 100 are sent
  one at a time on the same process, with no warm-up. The server is on CPU 0
  and the client on the rest. Idle memory is `VmRSS` one second after
  `READY`, before any request, from three more processes. Peak memory under
  load is the server's `VmHWM` at the end of its throughput cell.
- **Every answer is checked before timing**: status and body for each
  scenario, and for `validated` four invalid requests that must be refused
  with a 4xx. Every framework passed in every mode.
- **Load.** Other sessions share this machine. Each cell, and each start-up
  run, waited for the 1-minute load to fall under 6. The throughput run
  started at a load of 23 and waited; no cell started over 6, and the highest
  reading at any cell's start or end was 7.2. Start-up runs saw 2.6 to 4.1.
  The tables give the load per cell.

| Scenario | Request |
|---|---|
| `static` | `GET /static` |
| `param` | `GET /user/42`, with the 1,000 `/r<i>/:id` routes also registered |
| `routes-1000` | `GET /r999/7`, the last of 1,000 param routes |
| `middleware` | `GET /mw/hit` behind three middleware |
| `json` | `POST /json {"n":7}`, a JSON reply |
| `validated` | `POST /validated/42?limit=10 {"name":"ada","age":36}`: the body and the query checked by the framework's own validation, a JSON reply built from the parsed values |

### Noise, and which figure to read

This run had short bursts from other sessions that the load check could not
see in advance. In 70 of the 120 throughput cells, at least one of the five
rounds ran under 60% of that cell's best (for example 18,000 req/s against
84,000), in no pattern by framework or mode; in 17 cells, two or more did.
The median of five survives one such round but not two. So this page gives
two figures:

- **the median**, as the earlier runs did;
- **the best of the five rounds**, which no burst can raise, and is the
  figure compared across modes below.

Where the two disagree, the median has lost rounds to a burst. Among the
rounds within 15% of their cell's best, the spread is 4% in the median cell
and 12% at the 90th percentile, so a difference of a few percent between two
cells is not a result.

## Requests per second

### Best of the five rounds

| Framework · mode | `static` | `param` | `routes-1000` | `middleware` | `json` | `validated` |
|---|---:|---:|---:|---:|---:|---:|
| @bunnery/common · plain | 128,744 | 124,562 | 122,848 | 119,083 | 84,383 | 66,509 |
| @bunnery/common · `bun --aot` | 123,749 | 126,202 | 121,933 | 119,270 | 83,691 | 67,058 |
| @bunnery/common · compiled | 113,152 | 111,566 | 108,351 | 106,588 | 68,241 | 50,024 |
| @bunnery/common · compiled, ordered | 112,586 | 112,759 | 109,489 | 107,448 | 68,788 | 50,347 |
| Hono 5.0.0 · plain | 138,557 | 76,876 | 76,293 | 100,675 | 86,363 | 57,895 |
| Hono 5.0.0 · `bun --aot` | 137,665 | 76,975 | 75,536 | 101,024 | 85,515 | 57,347 |
| Hono 5.0.0 · compiled | 130,019 | 73,183 | 72,273 | 92,116 | 81,767 | 47,732 |
| Hono 5.0.0 · compiled, ordered | 127,185 | 72,947 | 72,040 | 91,717 | 80,403 | 47,178 |
| Elysia 1.4.32 · plain | 112,218 | 89,501 | 68,129 | 84,099 | 89,609 | 38,211 |
| Elysia 1.4.32 · `bun --aot` | 112,957 | 88,968 | 67,401 | 83,981 | 89,334 | 38,428 |
| Elysia 1.4.32 · compiled | 109,135 | 86,221 | 65,054 | 61,997 | 84,815 | 33,732 |
| Elysia 1.4.32 · compiled, ordered | 108,873 | 87,250 | 65,294 | 61,817 | 84,401 | 33,893 |
| Bun.serve routes (floor) · plain | 151,555 | 147,712 | 89,062 | 148,861 | 104,602 | 79,544 |
| Bun.serve routes (floor) · `bun --aot` | 153,227 | 148,756 | 89,157 | 151,604 | 104,992 | 81,042 |
| Bun.serve routes (floor) · compiled | 146,437 | 148,867 | 89,645 | 147,840 | 103,658 | 69,963 |
| Bun.serve routes (floor) · compiled, ordered | 151,896 | 149,694 | 90,047 | 147,428 | 103,515 | 69,423 |
| @bunnery/nest (reference) · plain | 84,343 | 85,999 | 84,137 | 77,146 | 56,518 | 28,898 |
| @bunnery/nest (reference) · `bun --aot` | 85,597 | 84,150 | 84,197 | 76,871 | 56,138 | 28,776 |
| @bunnery/nest (reference) · compiled | 74,321 | 71,528 | 70,262 | 65,751 | 42,285 | 18,527 |
| @bunnery/nest (reference) · compiled, ordered | 73,212 | 71,536 | 69,957 | 65,867 | 42,514 | 18,758 |

### Median of the five rounds

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 123,851 | 121,395 | 120,919 | 109,038 | 79,689 | 65,066 |
| bun-common (BunHttpAdapter) · aot | 119,555 | 124,731 | **121,743** | 118,387 | 81,672 | 65,451 |
| bun-common (BunHttpAdapter) · compiled | 111,367 | 108,695 | 108,139 | 104,407 | 67,782 | 49,033 |
| bun-common (BunHttpAdapter) · ordered | 112,092 | 105,217 | 105,749 | 105,856 | 67,913 | 41,187 |
| Hono · plain | 112,129 | 75,366 | 75,263 | 99,452 | 74,235 | 55,489 |
| Hono · aot | 136,351 | 74,609 | 75,182 | 99,140 | 85,224 | 57,023 |
| Hono · compiled | 123,756 | 71,628 | 70,310 | 90,800 | 80,033 | 47,175 |
| Hono · ordered | 120,522 | 62,745 | 70,868 | 87,603 | 79,624 | 46,951 |
| Elysia 1.4 · plain | 110,688 | 88,721 | 67,004 | 83,257 | 87,849 | 37,066 |
| Elysia 1.4 · aot | 111,119 | 77,971 | 66,213 | 83,250 | 88,847 | 37,837 |
| Elysia 1.4 · compiled | 108,640 | 85,425 | 64,651 | 60,798 | 84,077 | 33,352 |
| Elysia 1.4 · ordered | 101,450 | 81,852 | 33,701 | 60,891 | 83,591 | 33,431 |
| Bun.serve routes (floor) · plain | **149,428** | 131,140 | 78,577 | 143,849 | **102,740** | 75,307 |
| Bun.serve routes (floor) · aot | 145,778 | 143,595 | 88,312 | 138,983 | 32,256 | **79,318** |
| Bun.serve routes (floor) · compiled | 144,030 | 147,126 | 88,244 | **145,338** | 101,787 | 67,580 |
| Bun.serve routes (floor) · ordered | 146,153 | **148,568** | 88,660 | 141,735 | 100,861 | 68,357 |
| bun-nest (Nest) · plain | 83,987 | 84,387 | 82,922 | 74,572 | 55,353 | 28,746 |
| bun-nest (Nest) · aot | 82,630 | 82,927 | 82,644 | 75,766 | 55,589 | 28,621 |
| bun-nest (Nest) · compiled | 73,264 | 71,174 | 69,903 | 64,889 | 42,073 | 18,163 |
| bun-nest (Nest) · ordered | 71,738 | 70,912 | 69,064 | 63,773 | 41,438 | 18,533 |

### Spread across rounds ((max − min) / median)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 25.4% | 50.8% | 28.2% | 61.8% | 83.4% | 83.4% |
| bun-common (BunHttpAdapter) · aot | 64.3% | 2.2% | 3.1% | 15.8% | 18.6% | 4.8% |
| bun-common (BunHttpAdapter) · compiled | 9.7% | 6.9% | 2.5% | 58.6% | 78.4% | 19.1% |
| bun-common (BunHttpAdapter) · ordered | 29.1% | 60.3% | 81.1% | 80.2% | 78.8% | 94.8% |
| Hono · plain | 97.1% | 43.7% | 81.8% | 79.5% | 95.7% | 45.7% |
| Hono · aot | 79.1% | 18.2% | 13.3% | 82.7% | 67.3% | 5.0% |
| Hono · compiled | 27.6% | 13.5% | 73.0% | 84.5% | 84.3% | 50.1% |
| Hono · ordered | 75.7% | 91.3% | 79.1% | 82.2% | 81.5% | 77.4% |
| Elysia 1.4 · plain | 50.5% | 18.8% | 21.4% | 42.1% | 82.2% | 88.1% |
| Elysia 1.4 · aot | 19.5% | 20.5% | 18.5% | 80.5% | 4.4% | 3.6% |
| Elysia 1.4 · compiled | 72.2% | 78.9% | 79.4% | 2.7% | 6.1% | 76.7% |
| Elysia 1.4 · ordered | 84.2% | 83.1% | 150.7% | 80.3% | 65.2% | 6.1% |
| Bun.serve routes (floor) · plain | 10.5% | 88.2% | 87.5% | 81.5% | 81.2% | 49.1% |
| Bun.serve routes (floor) · aot | 82.1% | 7.3% | 10.4% | 86.0% | 255.4% | 79.6% |
| Bun.serve routes (floor) · compiled | 79.4% | 71.2% | 3.9% | 60.2% | 79.6% | 81.0% |
| Bun.serve routes (floor) · ordered | 82.4% | 4.7% | 2.1% | 68.7% | 81.5% | 79.3% |
| bun-nest (Nest) · plain | 58.0% | 2.6% | 2.2% | 81.9% | 74.1% | 80.3% |
| bun-nest (Nest) · aot | 26.6% | 9.9% | 38.7% | 4.4% | 4.2% | 21.1% |
| bun-nest (Nest) · compiled | 79.8% | 25.2% | 1.6% | 3.7% | 3.4% | 45.5% |
| bun-nest (Nest) · ordered | 80.2% | 24.1% | 2.0% | 8.1% | 3.0% | 2.2% |

### Each mode against plain (best rounds)

| Framework · mode | `static` | `param` | `routes-1000` | `middleware` | `json` | `validated` |
|---|---:|---:|---:|---:|---:|---:|
| @bunnery/common · `bun --aot` | −4% | +1% | −1% | +0% | −1% | +1% |
| @bunnery/common · compiled | −12% | −10% | −12% | −10% | −19% | −25% |
| @bunnery/common · compiled, ordered | −13% | −9% | −11% | −10% | −18% | −24% |
| Hono 5.0.0 · `bun --aot` | −1% | +0% | −1% | +0% | −1% | −1% |
| Hono 5.0.0 · compiled | −6% | −5% | −5% | −9% | −5% | −18% |
| Hono 5.0.0 · compiled, ordered | −8% | −5% | −6% | −9% | −7% | −19% |
| Elysia 1.4.32 · `bun --aot` | +1% | −1% | −1% | −0% | −0% | +1% |
| Elysia 1.4.32 · compiled | −3% | −4% | −5% | −26% | −5% | −12% |
| Elysia 1.4.32 · compiled, ordered | −3% | −3% | −4% | −26% | −6% | −11% |
| Bun.serve routes (floor) · `bun --aot` | +1% | +1% | +0% | +2% | +0% | +2% |
| Bun.serve routes (floor) · compiled | −3% | +1% | +1% | −1% | −1% | −12% |
| Bun.serve routes (floor) · compiled, ordered | +0% | +1% | +1% | −1% | −1% | −13% |
| @bunnery/nest (reference) · `bun --aot` | +1% | −2% | +0% | −0% | −1% | −0% |
| @bunnery/nest (reference) · compiled | −12% | −17% | −16% | −15% | −25% | −36% |
| @bunnery/nest (reference) · compiled, ordered | −13% | −17% | −17% | −15% | −25% | −35% |

### The order file: `compiled, ordered` against `compiled` (best rounds)

| Framework | `static` | `param` | `routes-1000` | `middleware` | `json` | `validated` |
|---|---:|---:|---:|---:|---:|---:|
| @bunnery/common | −0.5% | +1.1% | +1.1% | +0.8% | +0.8% | +0.6% |
| Hono 5.0.0 | −2.2% | −0.3% | −0.3% | −0.4% | −1.7% | −1.2% |
| Elysia 1.4.32 | −0.2% | +1.2% | +0.4% | −0.3% | −0.5% | +0.5% |
| Bun.serve routes (floor) | +3.7% | +0.6% | +0.4% | −0.3% | −0.1% | −0.8% |
| @bunnery/nest (reference) | −1.5% | +0.0% | −0.4% | +0.2% | +0.5% | +1.2% |

### @bunnery/common against Hono and Elysia, same mode (best rounds)

| Mode | Rival | `static` | `param` | `routes-1000` | `middleware` | `json` | `validated` |
|---|---|---:|---:|---:|---:|---:|---:|
| plain | Hono | −7% | +62% | +61% | +18% | −2% | +15% |
| plain | Elysia | +15% | +39% | +80% | +42% | −6% | +74% |
| `bun --aot` | Hono | −10% | +64% | +61% | +18% | −2% | +17% |
| `bun --aot` | Elysia | +10% | +42% | +81% | +42% | −6% | +75% |
| compiled | Hono | −13% | +52% | +50% | +16% | −17% | +5% |
| compiled | Elysia | +4% | +29% | +67% | +72% | −20% | +48% |
| compiled, ordered | Hono | −11% | +55% | +52% | +17% | −14% | +7% |
| compiled, ordered | Elysia | +3% | +29% | +68% | +74% | −18% | +49% |

### Against the second run (medians)

The second run measured develop 3ac77c6c the same way, with the
compiled @bunnery/common and @bunnery/nest built with
`--compile-in-place` and `@routejs/router`'s `src/route.mjs` as a second
entry point. Between the two runs, Hono, Elysia and Bun.serve, which did
not change, moved by −15% to +6% (most by −2% to +5%), and in one cell
by −68% (Bun.serve `json` under `bun --aot`: three of its five rounds
fell in a burst). The machine moves that much between runs, so only a
change well past it is a result. @bunnery/common's compiled cells moved
+3% to +7%, against +1% to +5% for the rivals' compiled cells: at most a
small gain, not a measured one.

| Framework · mode | `static` | `param` | `routes-1000` | `middleware` | `json` | `validated` |
|---|---:|---:|---:|---:|---:|---:|
| @bunnery/common · plain | 121,199 → 123,851 (+2%) | 122,639 → 121,395 (−1%) | 118,172 → 120,919 (+2%) | 116,171 → 109,038 (−6%) | 79,715 → 79,689 (−0%) | 62,331 → 65,066 (+4%) |
| @bunnery/common · `bun --aot` | 121,133 → 119,555 (−1%) | 120,603 → 124,731 (+3%) | 117,463 → 121,743 (+4%) | 116,192 → 118,387 (+2%) | 79,841 → 81,672 (+2%) | 63,796 → 65,451 (+3%) |
| @bunnery/common · compiled | 105,054 → 111,367 (+6%) | 104,343 → 108,695 (+4%) | 103,665 → 108,139 (+4%) | 99,578 → 104,407 (+5%) | 63,579 → 67,782 (+7%) | 47,426 → 49,033 (+3%) |
| Hono 5.0.0 · plain | 131,962 → 112,129 (−15%) | 74,281 → 75,366 (+1%) | 72,897 → 75,263 (+3%) | 96,432 → 99,452 (+3%) | 82,898 → 74,235 (−10%) | 56,010 → 55,489 (−1%) |
| Hono 5.0.0 · `bun --aot` | 131,005 → 136,351 (+4%) | 74,602 → 74,609 (+0%) | 73,509 → 75,182 (+2%) | 96,241 → 99,140 (+3%) | 83,282 → 85,224 (+2%) | 54,574 → 57,023 (+4%) |
| Hono 5.0.0 · compiled | 126,312 → 123,756 (−2%) | 71,023 → 71,628 (+1%) | 69,233 → 70,310 (+2%) | 91,267 → 90,800 (−1%) | 77,550 → 80,033 (+3%) | 46,665 → 47,175 (+1%) |
| Elysia 1.4.32 · plain | 109,776 → 110,688 (+1%) | 83,856 → 88,721 (+6%) | 65,455 → 67,004 (+2%) | 80,160 → 83,257 (+4%) | 86,697 → 87,849 (+1%) | 36,643 → 37,066 (+1%) |
| Elysia 1.4.32 · `bun --aot` | 108,766 → 111,119 (+2%) | 86,042 → 77,971 (−9%) | 65,308 → 66,213 (+1%) | 80,289 → 83,250 (+4%) | 86,880 → 88,847 (+2%) | 36,189 → 37,837 (+5%) |
| Elysia 1.4.32 · compiled | 105,920 → 108,640 (+3%) | 82,804 → 85,425 (+3%) | 63,062 → 64,651 (+3%) | 58,657 → 60,798 (+4%) | 79,786 → 84,077 (+5%) | 31,977 → 33,352 (+4%) |
| Bun.serve routes (floor) · plain | 146,342 → 149,428 (+2%) | 143,683 → 131,140 (−9%) | 86,541 → 78,577 (−9%) | 146,142 → 143,849 (−2%) | 100,766 → 102,740 (+2%) | 76,932 → 75,307 (−2%) |
| Bun.serve routes (floor) · `bun --aot` | 146,047 → 145,778 (−0%) | 142,401 → 143,595 (+1%) | 86,653 → 88,312 (+2%) | 145,413 → 138,983 (−4%) | 100,755 → 32,256 (−68%) | 77,097 → 79,318 (+3%) |
| Bun.serve routes (floor) · compiled | 147,976 → 144,030 (−3%) | 144,663 → 147,126 (+2%) | 87,024 → 88,244 (+1%) | 138,443 → 145,338 (+5%) | 99,082 → 101,787 (+3%) | 67,603 → 67,580 (−0%) |
| @bunnery/nest (reference) · plain | 82,113 → 83,987 (+2%) | 83,103 → 84,387 (+2%) | 79,508 → 82,922 (+4%) | 74,625 → 74,572 (−0%) | 54,023 → 55,353 (+2%) | 27,364 → 28,746 (+5%) |
| @bunnery/nest (reference) · `bun --aot` | 82,683 → 82,630 (−0%) | 81,742 → 82,927 (+1%) | 80,240 → 82,644 (+3%) | 74,343 → 75,766 (+2%) | 53,173 → 55,589 (+5%) | 27,843 → 28,621 (+3%) |
| @bunnery/nest (reference) · compiled | 71,632 → 73,264 (+2%) | 69,455 → 71,174 (+2%) | 67,638 → 69,903 (+3%) | 63,324 → 64,889 (+2%) | 40,517 → 42,073 (+4%) | 17,256 → 18,163 (+5%) |

### Latency p50 / p99 (ms, median of rounds)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 0.50 / 0.83 | 0.51 / 0.90 | 0.52 / 0.85 | 0.54 / 0.96 | 0.77 / 1.35 | 0.96 / 1.92 |
| bun-common (BunHttpAdapter) · aot | 0.51 / 0.93 | 0.50 / 0.87 | 0.51 / 0.92 | 0.53 / 0.89 | 0.76 / 1.16 | 0.96 / 1.45 |
| bun-common (BunHttpAdapter) · compiled | 0.56 / 0.97 | 0.57 / 1.04 | 0.58 / 1.01 | 0.60 / 0.94 | 0.93 / 1.20 | 1.27 / 1.81 |
| bun-common (BunHttpAdapter) · ordered | 0.56 / 1.00 | 0.56 / 0.96 | 0.57 / 1.04 | 0.59 / 1.01 | 0.92 / 1.42 | 1.48 / 3.92 |
| Hono · plain | 0.60 / 1.39 | 0.81 / 1.43 | 0.81 / 1.36 | 0.62 / 1.08 | 0.77 / 1.33 | 1.09 / 1.96 |
| Hono · aot | 0.46 / 0.88 | 0.80 / 1.55 | 0.81 / 1.43 | 0.62 / 1.09 | 0.73 / 1.02 | 1.09 / 1.76 |
| Hono · compiled | 0.50 / 0.75 | 0.85 / 1.43 | 0.86 / 1.50 | 0.69 / 1.03 | 0.78 / 1.10 | 1.33 / 1.86 |
| Hono · ordered | 0.50 / 0.85 | 0.94 / 3.00 | 0.86 / 1.38 | 0.69 / 1.43 | 0.79 / 1.19 | 1.33 / 1.83 |
| Elysia 1.4 · plain | 0.57 / 0.91 | 0.71 / 1.02 | 0.94 / 1.28 | 0.75 / 1.12 | 0.70 / 1.26 | 1.69 / 2.59 |
| Elysia 1.4 · aot | 0.56 / 0.90 | 0.72 / 1.11 | 0.94 / 1.54 | 0.75 / 1.12 | 0.70 / 1.05 | 1.65 / 2.26 |
| Elysia 1.4 · compiled | 0.58 / 0.88 | 0.74 / 1.08 | 0.98 / 1.36 | 1.03 / 1.57 | 0.75 / 1.05 | 1.88 / 2.70 |
| Elysia 1.4 · ordered | 0.58 / 1.05 | 0.74 / 1.15 | 1.62 / 5.13 | 1.03 / 1.49 | 0.75 / 1.12 | 1.88 / 2.47 |
| Bun.serve routes (floor) · plain | 0.41 / 0.83 | 0.43 / 0.86 | 0.76 / 1.50 | 0.42 / 0.89 | 0.61 / 0.91 | 0.80 / 1.25 |
| Bun.serve routes (floor) · aot | 0.41 / 0.85 | 0.43 / 0.84 | 0.71 / 1.03 | 0.44 / 0.87 | 2.59 / 4.29 | 0.78 / 1.29 |
| Bun.serve routes (floor) · compiled | 0.43 / 0.84 | 0.42 / 0.84 | 0.72 / 0.85 | 0.43 / 0.84 | 0.62 / 0.87 | 0.92 / 1.31 |
| Bun.serve routes (floor) · ordered | 0.43 / 0.81 | 0.42 / 0.83 | 0.71 / 0.88 | 0.44 / 0.84 | 0.62 / 0.90 | 0.92 / 1.29 |
| bun-nest (Nest) · plain | 0.73 / 1.78 | 0.73 / 1.74 | 0.74 / 1.79 | 0.80 / 2.22 | 1.12 / 2.23 | 2.14 / 3.65 |
| bun-nest (Nest) · aot | 0.73 / 1.78 | 0.74 / 1.79 | 0.74 / 1.77 | 0.81 / 2.20 | 1.12 / 2.23 | 2.15 / 3.69 |
| bun-nest (Nest) · compiled | 0.85 / 1.49 | 0.87 / 1.59 | 0.89 / 1.59 | 0.95 / 1.91 | 1.49 / 2.21 | 3.40 / 4.69 |
| bun-nest (Nest) · ordered | 0.86 / 1.51 | 0.88 / 1.56 | 0.90 / 1.58 | 0.96 / 1.90 | 1.49 / 2.22 | 3.34 / 4.54 |

### Peak RSS under load (MB, median of rounds)

The server process's peak resident memory (`VmHWM`) at the end of its cell: the warm-up and the measured run.

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 83.5 | 82.6 | 83.5 | 85.0 | 85.7 | 88.9 |
| bun-common (BunHttpAdapter) · aot | 85.2 | 84.5 | 85.2 | 86.8 | 86.6 | 91.0 |
| bun-common (BunHttpAdapter) · compiled | 47.7 | 47.6 | 47.3 | 47.5 | 48.5 | 49.1 |
| bun-common (BunHttpAdapter) · ordered | 47.1 | 47.1 | 47.1 | 46.9 | 47.9 | 48.3 |
| Hono · plain | 48.5 | 55.2 | 55.0 | 48.9 | 51.0 | 52.7 |
| Hono · aot | 50.7 | 56.4 | 56.3 | 50.3 | 52.5 | 54.8 |
| Hono · compiled | 38.1 | 41.5 | 41.6 | 37.6 | 40.0 | 39.6 |
| Hono · ordered | 38.0 | 41.5 | 41.6 | 37.7 | 39.9 | 39.6 |
| Elysia 1.4 · plain | 59.1 | 58.9 | 57.6 | 60.2 | 62.0 | 86.1 |
| Elysia 1.4 · aot | 60.9 | 61.0 | 59.2 | 61.7 | 64.2 | 88.8 |
| Elysia 1.4 · compiled | 45.1 | 45.1 | 44.0 | 44.9 | 47.5 | 45.5 |
| Elysia 1.4 · ordered | 45.0 | 45.0 | 44.1 | 45.0 | 47.5 | 45.4 |
| Bun.serve routes (floor) · plain | 48.1 | 49.1 | 49.0 | 50.1 | 51.7 | 56.2 |
| Bun.serve routes (floor) · aot | 49.9 | 50.9 | 51.1 | 51.8 | 53.4 | 58.0 |
| Bun.serve routes (floor) · compiled | 43.8 | 44.1 | 43.9 | 44.1 | 46.6 | 47.6 |
| Bun.serve routes (floor) · ordered | 43.8 | 44.2 | 44.1 | 44.1 | 46.7 | 47.8 |
| bun-nest (Nest) · plain | 143.9 | 142.7 | 144.8 | 148.0 | 147.5 | 144.9 |
| bun-nest (Nest) · aot | 149.2 | 148.6 | 143.4 | 147.2 | 148.4 | 150.5 |
| bun-nest (Nest) · compiled | 71.3 | 71.1 | 71.0 | 71.2 | 70.9 | 69.0 |
| bun-nest (Nest) · ordered | 69.4 | 69.6 | 69.2 | 69.3 | 69.7 | 67.3 |

### 1-minute load at the start → end of each cell (highest across rounds)

| Framework | static | param | routes-1000 | middleware | json | validated |
|---|---:|---:|---:|---:|---:|---:|
| bun-common (BunHttpAdapter) · plain | 5.9 → 5.6 | 5.6 → 6.1 | 5.8 → 5.6 | 5.6 → 5.6 | 5.6 → 5.6 | 5.6 → 5.4 |
| bun-common (BunHttpAdapter) · aot | 5.4 → 7.2 | 5.6 → 5.2 | 5.2 → 5.0 | 5.0 → 4.5 | 4.5 → 4.1 | 4.1 → 3.9 |
| bun-common (BunHttpAdapter) · compiled | 3.9 → 3.8 | 3.8 → 3.6 | 3.6 → 3.5 | 3.5 → 3.5 | 3.5 → 3.4 | 3.4 → 3.2 |
| bun-common (BunHttpAdapter) · ordered | 3.2 → 3.3 | 3.3 → 3.3 | 3.3 → 3.3 | 3.3 → 3.4 | 3.4 → 3.3 | 3.3 → 3.3 |
| Hono · plain | 3.3 → 3.4 | 3.4 → 4.0 | 4.0 → 4.1 | 4.1 → 4.1 | 4.1 → 4.3 | 4.3 → 4.5 |
| Hono · aot | 4.5 → 4.4 | 4.4 → 4.1 | 4.1 → 3.9 | 3.9 → 4.0 | 4.0 → 4.2 | 4.2 → 4.0 |
| Hono · compiled | 4.0 → 4.0 | 4.0 → 3.9 | 3.9 → 3.9 | 3.9 → 4.2 | 4.2 → 4.6 | 4.6 → 4.9 |
| Hono · ordered | 4.9 → 4.8 | 4.8 → 4.4 | 4.4 → 4.3 | 4.3 → 4.3 | 4.3 → 4.3 | 4.3 → 4.8 |
| Elysia 1.4 · plain | 4.8 → 4.9 | 4.9 → 5.1 | 5.1 → 4.8 | 4.8 → 4.6 | 4.6 → 4.5 | 4.5 → 4.4 |
| Elysia 1.4 · aot | 4.4 → 4.1 | 4.1 → 4.3 | 4.3 → 4.0 | 4.0 → 4.0 | 4.0 → 3.8 | 3.8 → 3.6 |
| Elysia 1.4 · compiled | 3.6 → 3.6 | 3.6 → 3.6 | 3.6 → 4.0 | 4.0 → 4.0 | 4.0 → 3.7 | 3.7 → 3.6 |
| Elysia 1.4 · ordered | 3.6 → 3.5 | 3.5 → 3.5 | 3.5 → 3.4 | 3.4 → 3.3 | 3.3 → 3.5 | 3.5 → 3.4 |
| Bun.serve routes (floor) · plain | 3.4 → 3.4 | 3.4 → 3.3 | 3.3 → 3.2 | 3.2 → 3.2 | 3.2 → 3.2 | 3.2 → 3.0 |
| Bun.serve routes (floor) · aot | 3.0 → 3.0 | 3.0 → 3.1 | 3.1 → 3.1 | 3.1 → 3.2 | 3.2 → 3.1 | 3.1 → 3.4 |
| Bun.serve routes (floor) · compiled | 3.4 → 3.3 | 3.3 → 3.3 | 3.3 → 3.2 | 3.2 → 3.1 | 3.1 → 3.3 | 3.3 → 3.3 |
| Bun.serve routes (floor) · ordered | 3.3 → 3.5 | 3.5 → 3.4 | 3.4 → 3.4 | 3.4 → 3.4 | 3.4 → 3.5 | 3.5 → 3.9 |
| bun-nest (Nest) · plain | 3.9 → 3.8 | 3.8 → 3.7 | 3.7 → 3.5 | 3.5 → 3.6 | 3.6 → 3.6 | 3.6 → 3.4 |
| bun-nest (Nest) · aot | 3.4 → 3.2 | 3.2 → 3.1 | 3.1 → 3.7 | 3.7 → 3.4 | 3.4 → 3.4 | 3.4 → 3.3 |
| bun-nest (Nest) · compiled | 3.3 → 3.2 | 3.2 → 3.3 | 3.3 → 3.3 | 3.3 → 3.1 | 3.1 → 3.0 | 3.0 → 2.9 |
| bun-nest (Nest) · ordered | 2.9 → 2.9 | 2.9 → 2.9 | 2.9 → 2.8 | 2.8 → 2.8 | 2.8 → 2.8 | 2.8 → 2.7 |

## Start-up, the first requests and idle memory

### static: time to first response and the first requests

Spawn → `READY` and spawn → first `200` (median, and min–max across runs); then the latency of request 1, and the mean of requests 1–10 and 1–100 on a fresh process, in ms.

| Framework · mode | READY | First 200 | First 200 (min–max) | Request 1 | Mean 1–10 | Mean 1–100 | Load start → end |
|---|---:|---:|---:|---:|---:|---:|---:|
| bunnery (BunHttpAdapter) · plain | 615.8 | 717.3 | 195.9–782.7 | 98.5 | 10.4 | 1.36 | 3.6 → 3.6 |
| bunnery (BunHttpAdapter) · aot | 6825.3 | 6843.9 | 6676.9–8030.2 | 19.7 | 2.12 | 0.28 | 3.7 → 3.7 |
| bunnery (BunHttpAdapter) · compiled | 18.4 | 20.9 | 20.7–22.2 | 2.52 | 0.30 | 0.07 | 3.4 → 3.4 |
| bunnery (BunHttpAdapter) · ordered | 18.3 | 20.9 | 20.4–22.4 | 2.50 | 0.30 | 0.07 | 3.4 → 3.4 |
| Hono · plain | 33.9 | 57.3 | 52.0–58.2 | 23.0 | 2.41 | 0.28 | 3.3 → 3.3 |
| Hono · aot | 804.4 | 826.1 | 820.5–851.3 | 21.3 | 2.32 | 0.27 | 3.1 → 3.1 |
| Hono · compiled | 5.31 | 9.70 | 9.50–11.5 | 4.37 | 0.49 | 0.08 | 3.2 → 3.2 |
| Hono · ordered | 5.51 | 9.92 | 9.55–11.3 | 4.40 | 0.49 | 0.09 | 3.1 → 3.1 |
| Elysia 1.4 · plain | 113.2 | 134.8 | 133.5–136.7 | 21.5 | 2.23 | 0.26 | 2.9 → 2.9 |
| Elysia 1.4 · aot | 4533.9 | 4555.8 | 4524.4–4588.0 | 21.7 | 2.23 | 0.26 | 2.8 → 2.9 |
| Elysia 1.4 · compiled | 38.0 | 52.3 | 51.9–53.3 | 14.3 | 1.47 | 0.18 | 2.9 → 2.9 |
| Elysia 1.4 · ordered | 38.0 | 52.1 | 51.5–54.2 | 14.0 | 1.44 | 0.17 | 2.7 → 2.7 |
| Bun.serve routes (floor) · plain | 102.0 | 104.0 | 102.6–121.7 | 1.97 | 0.25 | 0.05 | 2.7 → 2.7 |
| Bun.serve routes (floor) · aot | 806.9 | 809.2 | 794.0–825.0 | 2.14 | 0.26 | 0.06 | 2.7 → 2.7 |
| Bun.serve routes (floor) · compiled | 97.2 | 97.5 | 96.2–101.3 | 0.28 | 0.06 | 0.03 | 2.8 → 2.8 |
| Bun.serve routes (floor) · ordered | 97.0 | 97.3 | 95.9–113.3 | 0.31 | 0.07 | 0.04 | 2.7 → 2.7 |
| bunnery Nest (reference) · plain | 513.1 | 563.6 | 542.8–573.2 | 54.5 | 6.02 | 0.89 | 2.7 → 2.8 |
| bunnery Nest (reference) · aot | 12168.3 | 12221.0 | 12182.6–12280.7 | 52.6 | 5.86 | 0.90 | 3.1 → 3.1 |
| bunnery Nest (reference) · compiled | 69.2 | 70.7 | 69.9–73.1 | 1.55 | 0.21 | 0.07 | 3.2 → 3.2 |
| bunnery Nest (reference) · ordered | 68.8 | 70.5 | 69.7–71.6 | 1.60 | 0.22 | 0.07 | 3.1 → 3.1 |

### json: time to first response and the first requests

Spawn → `READY` and spawn → first `200` (median, and min–max across runs); then the latency of request 1, and the mean of requests 1–10 and 1–100 on a fresh process, in ms.

| Framework · mode | READY | First 200 | First 200 (min–max) | Request 1 | Mean 1–10 | Mean 1–100 | Load start → end |
|---|---:|---:|---:|---:|---:|---:|---:|
| bunnery (BunHttpAdapter) · plain | 632.0 | 747.8 | 708.1–869.6 | 107.2 | 11.6 | 1.77 | 3.6 → 4.1 |
| bunnery (BunHttpAdapter) · aot | 6665.5 | 6685.8 | 6661.2–6870.5 | 19.1 | 2.08 | 0.32 | 3.7 → 3.6 |
| bunnery (BunHttpAdapter) · compiled | 18.3 | 21.0 | 20.8–21.2 | 2.65 | 0.33 | 0.08 | 3.4 → 3.4 |
| bunnery (BunHttpAdapter) · ordered | 18.2 | 20.8 | 20.5–23.4 | 2.62 | 0.33 | 0.08 | 3.3 → 3.3 |
| Hono · plain | 34.1 | 56.8 | 53.4–58.5 | 22.6 | 2.45 | 0.31 | 3.3 → 3.3 |
| Hono · aot | 805.5 | 828.6 | 821.1–835.4 | 22.7 | 2.37 | 0.30 | 3.2 → 3.2 |
| Hono · compiled | 5.26 | 9.79 | 9.59–10.2 | 4.52 | 0.52 | 0.10 | 3.1 → 3.1 |
| Hono · ordered | 5.30 | 9.80 | 9.62–10.0 | 4.52 | 0.52 | 0.10 | 3.1 → 3.1 |
| Elysia 1.4 · plain | 112.4 | 134.3 | 133.3–137.1 | 22.1 | 2.30 | 0.28 | 2.9 → 2.9 |
| Elysia 1.4 · aot | 4532.0 | 4553.9 | 4525.3–4608.1 | 21.8 | 2.27 | 0.27 | 2.9 → 3.0 |
| Elysia 1.4 · compiled | 38.0 | 52.6 | 52.1–53.2 | 14.6 | 1.51 | 0.19 | 2.9 → 2.9 |
| Elysia 1.4 · ordered | 38.2 | 52.8 | 52.2–53.1 | 14.4 | 1.51 | 0.19 | 2.7 → 2.7 |
| Bun.serve routes (floor) · plain | 115.1 | 117.5 | 104.0–121.9 | 2.15 | 0.27 | 0.07 | 2.7 → 2.7 |
| Bun.serve routes (floor) · aot | 807.1 | 809.3 | 794.7–816.9 | 2.21 | 0.28 | 0.07 | 2.9 → 2.9 |
| Bun.serve routes (floor) · compiled | 96.8 | 97.3 | 96.1–99.9 | 0.41 | 0.08 | 0.04 | 2.8 → 2.8 |
| Bun.serve routes (floor) · ordered | 97.1 | 97.6 | 96.5–106.4 | 0.46 | 0.09 | 0.05 | 2.7 → 2.7 |
| bunnery Nest (reference) · plain | 510.7 | 567.9 | 532.6–572.2 | 51.8 | 5.74 | 0.82 | 2.8 → 2.8 |
| bunnery Nest (reference) · aot | 12175.6 | 12227.2 | 12183.2–12273.6 | 53.5 | 5.76 | 0.77 | 3.4 → 3.4 |
| bunnery Nest (reference) · compiled | 69.3 | 71.1 | 70.7–73.6 | 1.80 | 0.26 | 0.09 | 3.2 → 3.1 |
| bunnery Nest (reference) · ordered | 68.6 | 70.4 | 69.8–70.9 | 1.78 | 0.26 | 0.09 | 3.1 → 3.1 |

### Idle RSS

Resident memory (`VmRSS`) one second after `READY`, before any request (median of the runs, MB).

| Framework · mode | Idle RSS | Runs | Highest load at start |
|---|---:|---:|---:|
| bunnery (BunHttpAdapter) · plain | 55.7 | 3 | 3.8 |
| bunnery (BunHttpAdapter) · aot | 57.3 | 3 | 4.1 |
| bunnery (BunHttpAdapter) · compiled | 37.3 | 3 | 3.6 |
| bunnery (BunHttpAdapter) · ordered | 36.7 | 3 | 3.4 |
| Hono · plain | 31.0 | 3 | 3.3 |
| Hono · aot | 33.2 | 3 | 3.3 |
| Hono · compiled | 24.6 | 3 | 3.2 |
| Hono · ordered | 24.5 | 3 | 3.1 |
| Elysia 1.4 · plain | 43.4 | 3 | 3.1 |
| Elysia 1.4 · aot | 45.4 | 3 | 2.9 |
| Elysia 1.4 · compiled | 33.7 | 3 | 3.0 |
| Elysia 1.4 · ordered | 33.6 | 3 | 2.9 |
| Bun.serve routes (floor) · plain | 36.3 | 3 | 2.7 |
| Bun.serve routes (floor) · aot | 38.3 | 3 | 2.7 |
| Bun.serve routes (floor) · compiled | 31.8 | 3 | 2.9 |
| Bun.serve routes (floor) · ordered | 31.9 | 3 | 2.8 |
| bunnery Nest (reference) · plain | 103.5 | 3 | 2.7 |
| bunnery Nest (reference) · aot | 105.3 | 3 | 2.9 |
| bunnery Nest (reference) · compiled | 53.8 | 3 | 3.2 |
| bunnery Nest (reference) · ordered | 52.0 | 3 | 3.1 |

In the @bunnery/common app's plain `static` cell, start-up grew over the
first four runs (`READY` at 172, 213, 286 and 551 ms), then held at
about 620 ms, as in its `json` cell. No other cell did this, and the
cause was not found. Seven of its ten runs were steady, so its median is a
steady run's figure.

## Compiled executables

`-record` is the `--aot-record-order` build an `ordered` target's order file came from; `-ordered` is the rebuild with `--aot-order`.

| Executable | Build | Size |
|---|---:|---:|
| bun-common (BunHttpAdapter) | 1.2 s | 87.1 MB |
| Hono | 0.4 s | 77.3 MB |
| Elysia 1.4 | 1.0 s | 83.0 MB |
| Bun.serve routes (floor) | 0.4 s | 77.0 MB |
| bun-nest (Nest) | 2.5 s | 97.6 MB |
| bun-common (BunHttpAdapter)-record | 1.5 s | 87.1 MB |
| bun-common (BunHttpAdapter)-ordered | 4.6 s | 87.1 MB |
| Hono-record | 1.2 s | 77.3 MB |
| Hono-ordered | 0.4 s | 77.3 MB |
| Elysia 1.4-record | 0.8 s | 83.0 MB |
| Elysia 1.4-ordered | 0.8 s | 83.0 MB |
| Bun.serve routes (floor)-record | 0.3 s | 77.0 MB |
| Bun.serve routes (floor)-ordered | 0.7 s | 77.0 MB |
| bun-nest (Nest)-record | 4.2 s | 97.6 MB |
| bun-nest (Nest)-ordered | 9.2 s | 97.5 MB |

## What `--aot` is good for, and what it is not

**`bun --aot` (run mode) is a check, not a speed-up, and it costs start-up
time.** Throughput under `bun --aot` is within 4% of plain for every
framework in every scenario, best round against best round, inside the
noise. What changes is start-up: before serving, Bun checks the whole program
as a compile would. That took 6.8 s for the @bunnery/common app, 4.5 s for
Elysia, 0.8 s for Hono and for Bun.serve, and 12.2 s for the @bunnery/nest
app, against 0.06 to 0.7 s plain. Its use is the check: it reports, before
the program runs, what a compiled build would refuse or slow down.

**A compiled executable starts fast and uses less memory, but serves fewer
requests per second.**

- **Start-up.** Spawn to first `200` for the @bunnery/common app is 21 ms
  compiled against 717 ms plain, about 35 times faster. Hono is 9.7 ms
  against 57 ms, Elysia 53 ms against 134 ms, and the @bunnery/nest app 71 ms
  against 568 ms. Bun.serve gains least, 97 ms against 118 ms: most of its
  start-up is registering its 1,000 routes, which compiling does not shorten.
- **First requests.** On a fresh process, the first request to the
  @bunnery/common app takes 2.5 ms compiled against 98 ms plain. Across the
  first 100 requests it averages 0.07 ms against 1.4 ms, because the JIT has
  not warmed up yet. Every framework shows the same pattern.
- **Memory.** At idle, the @bunnery/common app uses 37 MB compiled against
  56 MB plain, a third less. Its peak under load is 48 MB against 84 MB.
  Hono and Elysia save about a fifth (Hono 25 MB against 31 MB idle), and
  the @bunnery/nest app about half (54 MB against 104 MB idle, 71 MB against
  145 MB at peak).
- **Throughput.** Once warm, compiled code is slower than the JIT:
  - @bunnery/common: 10% to 25% slower;
  - @bunnery/nest: 12% to 36%;
  - Hono: 5% to 18%;
  - Elysia: 3% to 26%;
  - Bun.serve: within 3%, except the validated route, 12% slower.

  The JIT optimises from what the program does at run time. On this build
  the compiled code has only the types to go on, and @bunnery/common's
  request path is mostly objects whose shapes the types do not pin down
  (below).

**The order file changed nothing measurable.** A build laid out by an
`--aot-record-order` profile was within 2.2% of the plain compiled build,
best round against best round, in 29 of 30 cells. The exception was
Bun.serve on `static`, at +3.7%. Start-up and the first requests also
matched to within a few percent. Its purpose is to lay the hot code out
together, which matters for a large program started cold from disk. These
programs fit in cache either way.

So `--aot` suits short-lived processes, where start-up and the first
requests matter more than throughput once warm:

- serverless functions, CLIs and jobs;
- autoscaled instances that start often;
- small containers, where memory is billed.

For a long-running server under steady load, the JIT is faster on this
build.

### @bunnery/common's compiled request path

`bun check --aot --explain` on the @bunnery/common app says 61% of the
property accesses in the app and its workspace packages compile to a
fixed-offset load. The rest need a check or a lookup. Almost all of those
are objects of unknown shape: parsed query strings, cookies, JSON bodies,
header maps and option objects built by spreading one record over another.
The report ranks one cause for them, and fixing it moves the same accesses
to the next. Fixing an `Object.assign` into `BunResponse`'s `options` gave
the top place to a `delete` in the logger; fixing that gave it to a spread
of log fields. Likewise, replacing a callback passed to `some()` gave the
top place to one passed to `then()`. The total did not move: 5,538 of 9,027
accesses at full speed before, 5,538 of 9,040 after the three fixes. An
interleaved A/B with and without them (five rounds each, compiled and plain,
on `param`, `middleware`, `json` and `validated`) agreed: best round against
best round, every cell was within 2%. The three fixes gained nothing, so
they were dropped; the figures on this page were measured without them.

## What the site can say

It **can** say, citing this page and its versions, on one 16-thread
machine with one server core:

- @bunnery/common runs under `bun --aot` and as a `bun build --compile
  --aot` executable with no workaround.
- Compiled, it reaches its first response in about 20 ms, against about
  0.7 s on the JIT, and uses about 40% less memory under load.
- In every mode, it served parameter routes 50% to 64% faster than Hono
  5.0.0 and 29% to 81% faster than Elysia 1.4.32.
- Compiled, it handled three middleware 16% faster than Hono and 72%
  faster than Elysia.
- It handled a route validating its body and query with zod 15% to 17%
  faster than Hono with `@hono/zod-validator` on the JIT, and 5% faster
  compiled, which is inside the noise.

It **cannot** say:

- that `--aot` makes bunnery faster once warm. Compiled is 10% to 25%
  slower, and `bun --aot` is the same speed.
- that bunnery is faster across the board. Hono is faster on a static
  route (7% to 13%), and both rivals on a plain JSON body: 2% to 6% on the
  JIT, 14% to 20% compiled.
- that an order file helps. It measured no difference.
