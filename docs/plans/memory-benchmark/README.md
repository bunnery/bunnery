# Memory and speed comparison: memory after N requests, Hyper as a target, the compared libraries at their latest — plan

**Status: plan only, researched 2026-12-23. Nothing is built; the open
questions are the maintainer's.** Next after 4.4.0: the maintainer chose it
to be built first of the plans researched that day. Written against
`develop` at `63aa8551` (#1212), on Bun 1.5.0+9749a871a, linux-x64 (16
threads, i9-11900H). No benchmark, test suite or load test was run for this
plan: every figure below that is not quoted from `benchmarks/results/` or
from a registry is an **estimate**, marked as one. Public names, flags and
file names are proposals; the maintainer decides them (§12).

It may later become a sub-plan of a future "benchmarks" plan (Q1). The
calibration runs of PR-M2 and PR-M3 go in an `evidence/` folder beside this
file.

## Contents

- [1. Summary](#1-summary)
- [2. What exists today](#2-what-exists-today)
- [3. Research](#3-research)
- [4. Design: the memory benchmark](#4-design-the-memory-benchmark)
- [5. Design: the leak verdict](#5-design-the-leak-verdict)
- [6. Design: the pass/fail leak check for bunnery](#6-design-the-passfail-leak-check-for-bunnery)
- [7. Design: Hyper as a target](#7-design-hyper-as-a-target)
- [8. Design: every compared library at its latest, and a check that warns](#8-design-every-compared-library-at-its-latest-and-a-check-that-warns)
- [9. How results reach the README and the site](#9-how-results-reach-the-readme-and-the-site)
- [10. PRs in order](#10-prs-in-order)
- [11. Tests that must exist](#11-tests-that-must-exist)
- [12. Open questions](#12-open-questions)
- [13. Estimates](#13-estimates)
- [14. Risks](#14-risks)
- [15. Docs to update](#15-docs-to-update)

## 1. Summary

Three pieces of work on `benchmarks/`:

1. **A memory benchmark** (`benchmarks/memory.ts`, name open, Q2): every
   framework, one fresh server per (target, body kind) cell, driven for an
   **exact number of requests** (1,000,000 by default) with readings at
   start, after a warm-up, at 100k, 500k and 1M, each taken **twice**:
   immediately, and after a forced full GC in the server. Readings are the
   kernel's view (`VmRSS`, `VmHWM`, `smaps_rollup` `Pss_Anon`/`Anonymous`)
   and the engine's view (`bun:jsc` `heapStats()` and `memoryUsage()`,
   `process.memoryUsage()`). A **leak verdict** per cell comes from the slope
   of the post-GC heap and RSS across the checkpoints, with tolerances
   calibrated against a planted leak. Body kinds: JSON, XML, urlencoded,
   multipart, text, binary, a large JSON, a streamed request, a streamed
   response, and a mixed rotation.
2. **Hyper** (hyperjs.ai, `pontusab/hyper`, MIT) as a new target in
   `wrk.ts`, `coldstart.ts` and the memory benchmark. Its framework code is
   copied into the app by its CLI, so the benchmark vendors the copy in a
   directory of its own (`benchmarks/hyper/`, like `benchmarks/bunavel/`)
   and pins it by `hyper.lock.json` (component version and a SHA-256 per
   file).
3. **Every compared library at its latest**, plus `benchmarks/versions.ts`,
   a check that warns (and with `--strict` fails) when a compared library is
   behind npm, which each benchmark runs at start and records in its results.

A fourth piece follows from them: a short **pass/fail leak check** for
bunnery's own packages (@bunnery/common and @bunnery/nest at 200k requests per
body kind), run per merge window and on PRs that touch request or response
handling.

## 2. What exists today

| Path | What it is | What this plan changes |
|---|---|---|
| `benchmarks/wrk.ts` (1,211 lines) | the scenario benchmark: native `wrk`, one fresh server per (target, mode, scenario) cell, server pinned to CPU 0 and `wrk` to the rest (`taskset`), timed runs (`-d`), medians of rounds. Memory: `peakRssMb()` reads **`VmHWM` once, after the measured run** (lines 718–730), so each cell's figure covers its 2 s warm-up and 5 s run, at a request count that differs per framework (its throughput × 7 s) | its shared machinery moves to a module (PR-M0); Hyper added (PR-H2) |
| `benchmarks/coldstart.ts` (517 lines) | start-up and **idle RSS** (`VmRSS` one second after `READY`, before any request) | Hyper added |
| `benchmarks/scenarios/shared.ts` | `serve(start)` prints `READY <port>`, SIGTERM exits normally; the shared route set, the validated route's zod schemas | gains the memory control channel (§4.4) |
| `benchmarks/scenarios/targets/*.ts` | one entry per framework: `bun-common`, `bun-nest` (`../nest-app.ts`), `express`, `hono`, `elysia`, `elysia2` (both via `elysia-app.ts`), `bun-serve` | gain the new routes (§4.2) |
| `benchmarks/scenarios/parse-body.ts` | @bunnery/common's and @bunnery/nest's body parsing as benchmarked (`retainBuffer: false`, `detectFileType: false`) | unchanged; the large-JSON cap (§4.2) is set per target |
| `benchmarks/bunavel/` | bunavel as a package of its own (standard decorators, its own `tsconfig.json`, lock `bunavel@0.1.0`) | bumped to 0.2.1 (PR-V1) |
| `benchmarks/hyper-express/` | hyper-express 7.0.2 on uWebSockets.js **v20.69.0** (cloned by `npm run setup`), run under Node.js; it does not load under Bun | uWS tag bumped (PR-V1); a Node control channel (§4.4) |
| `benchmarks/package.json`, `bun.lock` | the comparators: `hono@5.0.0`, `hono4` = `npm:hono@4.12.21` (exact), `elysia@1.4.32`, `elysia2` = `npm:elysia@2.0.0-rc.7` (exact), `express@5.2.1`, `@hono/zod-validator@0.9.1`, `autocannon@8.0.0`, `zod@4.6.7` (locked versions read from `bun.lock`) | PR-V1 |
| `benchmarks/router-guard.ts` | the router regression guard. **Imports `hono4` deliberately**: its comment (line 50) and the README ("Machine drift") say Hono 4.12.21 is the version `baselines/router.json` was recorded with, and its cells measure the machine's drift, so its code must not change under the baseline | **`hono4` stays frozen** unless the baseline is re-recorded (Q8) |
| `benchmarks/results/*.md`, `*.json` | `scenarios-wrk`, `body-scenarios-wrk`, `multipart-wrk`, `machinery-wrk` (Bun 1.4.2, 4 CPUs), `aot-frameworks`, `aot-bunavel`, … | gains `memory-*.md`/`.json` |
| `benchmarks/README.md` | method per tool; "**Memory.** Each cell records its server's peak resident memory (`VmHWM`) …" (line 377) | a new "Memory benchmark" section; Hyper in the target lists |
| `site/src/performance.ts` | the home page's speed section, **hand-edited** from a run ("Change a figure here only with a new run there"); its one memory chart is "Memory at its peak under load" (compiled 48 MB vs `bun app.ts` 84 MB, the run of 2026-12-09) | a memory group (§9) |
| `scripts/typecheck.ts` | lists `benchmarks/tsconfig.json` and `benchmarks/bunavel/tsconfig.json` | lists `benchmarks/hyper/tsconfig.json` |
| `/tmp/claude-1000/bunnery-heavy-run.sh` | the heavy-run wrapper | every run here goes through it, `HEAVY_EXCLUSIVE=1` |
| Retention test precedents | `packages/contract/__tests__/zeroCost.test.ts` and `packages/jobs/__tests__/fixtures/processes/slot-wait-retention.ts` already use `Bun.gc(true)` and `bun:jsc` `heapStats().objectTypeCounts` | the same signal, per cell |

Machine-local tools found (`command -v`, 2026-12-23): `wrk` 4.1.0
(`/usr/bin/wrk`, Debian), `oha` 1.14.0 (`~/.cargo/bin/oha`, a local cargo
install, not a declared requirement), `ab`. Not installed: `bombardier`,
`autocannon` (as a command; it is a dependency of `bench.ts`), `hey`, `k6`,
`vegeta`, `h2load`.

## 3. Research

### 3.1 Driving exactly N requests

`wrk` runs for a duration (`-d`) and has no request-count option. The
options:

| Driver | Exact count | Body per request | Streamed (chunked) request | Rotation of kinds | Overhead | Available |
|---|---|---|---|---|---|---|
| **`wrk` + a Lua counter** | to within `-c` (see below) | any, from Lua (`wrk.format`) | a pre-encoded chunked body (`Transfer-Encoding: chunked`, chunk framing written in Lua) | yes, `request()` cycles a table | a `response()` callback makes `wrk` parse every response (the SCRIPTING doc calls it out as costly); the server on one core stays the bottleneck | already required by `wrk.ts` |
| `oha -n N` | exact | one body per run (`-d`, `-D file`, `-F` multipart, curl-compatible) | no | no | low; `--output-format json` | machine-local only |
| `bombardier -n N` | exact | one body per run (`-f file`) | no | no | low | not installed |
| `autocannon` `amount` | exact | one body, or `requests[]` sequences per connection | no | yes (`requests` array) | JavaScript; `bench.ts` measured it capping near 70k req/s in-process (README "Scenario benchmark with `wrk`") | npm dependency, 8.0.0 locked |
| A Bun driver (`fetch` in a loop, N workers) | exact | any | yes, a real `ReadableStream` body with gaps between chunks | yes | JavaScript; a client on the other cores | nothing to install |

**`wrk` stop at a count.** The SCRIPTING document lists
`thread:stop() - stop the thread` and notes it "can only be called while the
thread is running" (checked in `/usr/share/doc/wrk/SCRIPTING.gz`). A script
gives each thread its share (`setup(thread)` sets `quota = N / threads`;
`response()` counts and calls `wrk.thread:stop()` at the quota). Each
connection may have one request in flight when its thread stops, so the
server can see up to `-c` (64) more than N: 0.0064% of 1M. The orchestrator
records both the client's count and the server's own count (§4.4), and the
report shows the server's.

**Recommendation:** `wrk` + Lua counter as the default driver (already a
requirement, one tool for every kind including the rotation), a Bun driver
for the two scenarios `wrk` cannot do honestly (a request body that arrives
over time, and a client that aborts a streamed response; §4.2), and `oha` as
an optional `--driver oha` cross-check of the count and of the readings on
the single-body kinds, never required (Q3).

### 3.2 Forcing a GC in the server from outside

| Channel | How | For | Against |
|---|---|---|---|
| **stdin/stdout lines** (recommended) | the orchestrator writes `mem gc\n` to the server's stdin; `serve()` in `shared.ts` answers one line `MEM {json}` on stdout, which the orchestrator already reads for `READY` | no route added to any framework, no request through the framework's pipeline (which would allocate in the cell it measures), works in `plain`, `aot`, `compiled` and `ordered` modes and under Node | the server must keep stdin open (it is a pipe from `Bun.spawn`) |
| an admin route (`GET /__bench/mem`) | registered in each target | trivial | goes through each framework's router and allocates there; differs per framework; a 1,001st route |
| a signal (`SIGUSR2`) + stdout | `process.on("SIGUSR2")` | no input pipe | one-way unless stdout is read anyway; SIGUSR1 is the inspector's in Node |
| a second `Bun.serve` on another port | a control server in the same process | uniform | its own allocations, a socket, and `hyper-express-node` needs `node:http` |

**Forcing the GC.** `Bun.gc(true)` is a synchronous full collection
(already used by @bunnery/jobs' and @bunnery/cache's tests). The answer runs
`Bun.gc(true)`, `await Bun.sleep(0)`, `Bun.gc(true)` again (finalisers and
promise jobs released by the first pass), then reads. Under Node
(`hyper-express-node`), `global.gc()` needs `--expose-gc` on its command
line, and the heap reading is `v8.getHeapStatistics()`.

**What the GC does not give back.** A full GC frees JavaScript objects; it
does not make the allocator return pages to the kernel. Bun's allocator
(mimalloc) keeps freed pages for reuse and returns them after a delay, so a
post-GC `VmRSS` can stay at its high level while the heap is flat. That is
why the verdict (§5) leads with the engine's numbers (`heapSize`,
`objectCount`) and treats RSS as a second signal, and why each post-GC RSS
reading is taken twice: at once and after a settle of 2 s (assumed enough;
PR-M2 measures it). Whether `Bun.shrink()` exists and helps on 1.5.0 is
unverified (Q5).

### 3.3 What can be read

| Source | Fields | Notes |
|---|---|---|
| `/proc/<pid>/status` | `VmRSS`, `VmHWM`, `RssAnon`, `RssFile`, `RssShmem`, `VmSwap` | free to read; the server runs under `taskset`, which execs it, so the pid is the server's (as `peakRssMb()` relies on today) |
| `/proc/<pid>/smaps_rollup` | `Rss`, `Pss`, `Pss_Anon`, `Pss_File`, `Anonymous`, `Private_Dirty`, `Swap` | Linux ≥ 4.14; `Pss_Anon` is the leak-relevant part, without shared library pages that differ per framework's dependency set |
| `process.memoryUsage()` | `rss`, `heapTotal`, `heapUsed`, `external`, `arrayBuffers` | Bun and Node |
| `bun:jsc` `heapStats()` | `heapSize`, `heapCapacity`, `extraMemorySize`, `objectCount`, `protectedObjectCount`, `objectTypeCounts` | `objectTypeCounts` names **what** grew (`Promise`, `Request`, `ReadableStream`, `Uint8Array`…): the leak report prints the top 10 growers |
| `bun:jsc` `memoryUsage()` | `current`, `peak`, `currentCommit`, `peakCommit`, `pageFaults` | the allocator's view |

### 3.4 Body limits that a large JSON meets (read from source and docs)

| Framework | Default JSON limit | Source |
|---|---|---|
| @bunnery/common (and @bunnery/nest) | 100 KB (`DEFAULT_MAX_CONTENT_LENGTH`; 10 MB for multipart and raw) | `packages/common/README.md` line 1587 |
| Express 5 (`express.json()`) | 100 KB | body-parser default |
| Hyper | 1 MiB (`DEFAULT_BODY_LIMIT_BYTES = 1_048_576`), JSON depth capped (`maxJsonDepth`) | `src/hyper/core/security.ts` of the scaffold |
| Hono, Elysia, `Bun.serve` | none of their own; `Bun.serve`'s `maxRequestBodySize` (128 MiB default, assumed) | not checked further |

So a large JSON either stays under 100 KB or every target raises its cap
explicitly (§4.2, Q6).

### 3.5 Hyper

Read from `github.com/pontusab/hyper` (main, pushed 2026-12-23, 370 stars,
MIT), `registry.npmjs.org/create-hyper`, `https://hyperjs.ai/r/index.json`,
and a scaffold made non-interactively in a scratch folder beside the
checkout, not kept (`bun create hyper app --template minimal --dir app
--yes --no-install --no-git --no-agent-rules`; no install, no load).

- **What it is.** "High-performance TypeScript API framework built for Bun.
  Native Bun.serve routing, zero-allocation hot paths, OpenAPI, typed RPC,
  and Standard Schema." Bun ≥ 1.5.0 (`engines`).
- **How an app is made.** `bun create hyper my-app` runs `create-hyper`
  (1.3.1, "thin shim over `@usehyper/cli init`"). `hyper init` has templates
  `minimal`, `api`, `ai`, `production`, flags `--template/-t`, `--dir/-d`,
  `--add a,b`, `--yes/-y`, `--json`, `--no-install`, `--no-git`,
  `--agent-rules`, `--alias`, `--base-dir`, `--force`, and goes
  non-interactive under CI, an AI agent (`CLAUDECODE`, `CURSOR_AGENT`, …) or
  no TTY.
- **Where the framework code lives.** `hyper init` writes the components'
  source into the app (`src/hyper/core/**`, 31 files, about 262 KB for
  `core` 1.4.0), fetched from `https://hyperjs.ai/r/<name>(@<version>).json`
  with a bundled offline snapshot as fallback, and records each component's
  `version`, `installedAt` and a **SHA-256 per file** in `hyper.lock.json`.
  The app imports `@hyper/core` through a `tsconfig` path alias. Its only
  package dependencies are `@types/bun` and `@usehyper/cli` (for `hyper
  add/diff/update`). `core` declares no peer dependencies.
- **How it serves.** `serve(app, { port })` from `@hyper/core/bun`
  (`adapters/bun.ts`): `Bun.serve({ routes: app.routes, fetch: app.fetch,
  idleTimeout: 10, maxRequestBodySize })` — routes compiled onto Bun's native
  route table. The minimal app `export default`s the `Hyper` instance.
- **Bodies it parses** (`parseBodyAuto` in `core/request.ts`): JSON and
  `+json` (with a prototype-pollution reviver only when the text contains a
  forbidden key), `text/*` as a string, urlencoded into a flat object
  (`URLSearchParams`), multipart through `new Response(bytes).formData()`,
  anything else as an `ArrayBuffer`. **No XML.** A route with `rawBody: true`
  gets the request unread, its stream capped by `withBodyLimit`; responses
  stream with `stream(asyncIterable)` and `sse()`.
- **Validation.** Standard Schema for params, query, headers, body and
  responses, so the benchmark's zod schemas fit as they are.
- **Pinning a copied framework.** The version that matters is
  `hyper.lock.json`'s `components.core.version` (1.4.0 on 2026-12-23) and
  the file hashes, not the CLI's version (1.3.1). `https://hyperjs.ai/r/index.json`
  lists every component's latest version (`generatedAt`), so a freshness
  check needs no npm query for it.
- **Its own benchmark** (its README): TechEmpower-style plaintext, JSON, JSON
  POST and "real-world" on an Apple M4, single worker, 64 connections,
  `Bun AOT`, with a memory column (Hyper 32 MB, Hono 30.7 MB, Elysia v2 RC
  34.8 MB). Different method from ours (no fresh process per cell, no
  response checks stated).
- **Found on the way:** `bun create hyper app … -y` fails with
  `error: Invalid Argument '-y'`, while `--yes` works. That is Bun's
  `bun create` parsing every argument with its own flag parser before it
  hands an npm template to `bunx` (oven-sh/bun#7114, open since Bun 1.0.10;
  `create-expo -t`). It matters for Plan 2 too. Per the standing
  instruction, an issue below 1.4.0 gets a fresh issue on our build that
  links it; this plan only reports it (the coordinator files it).

### 3.6 Registry state of the compared libraries (queried 2026-12-23)

`curl registry.npmjs.org/<name>` (dist-tags) and the locks:

| Alias in `benchmarks/` | Package | Locked | Latest on its tag | Notes from the changelogs |
|---|---|---|---|---|
| `hono` | hono | 5.0.0 | **5.0.5** (`latest`) | patches only. 5.0.3 and 5.0.5 are security releases: 5.0.5 fixes a **HEAD request on a streaming GET leaving the stream running** (GHSA-mw99-gmf7-9h45) — a leak our streamed-response scenario would see (§4.2 adds `stream-head`), and quadratic `Content-Type` parsing in `validator()`; 5.0.3 fixes `validator()` skipping validation for a `Content-Type` with several media types. No API change for our target expected |
| `hono4` | hono | 4.12.21 | 4.13.28 (`latest-4`) | **frozen on purpose** (router-guard's baseline); see Q8 |
| `elysia` | elysia | 1.4.32 | **1.4.34** | security fixes (macro hooks, lifecycle hook compilation, coerced number `const`/`enum`, WebSocket message parsing); 1.4.x gets security updates only |
| `elysia2` | elysia | 2.0.0-rc.7 | **2.0.0-rc.11** (`rc`; also `next` = 2.0.0-beta.32, `experimental` = 2.0.0-exp.64) | rc.9, rc.10, rc.11 published 2026-12-10 to 12-22, no release notes on GitHub; to be verified by the response checks (`--verify`) |
| `express` | express | 5.2.1 | **5.3.0** | `res.send()` stops adding `Content-Length` when `Transfer-Encoding` is set; `qs` ^6.16.0 (CVE-2026-2391). Express 5.3 runs path-to-regexp 8.4.2 (the version `lib/utils/expressPath.ts` ports) |
| — | @hono/zod-validator | 0.9.1 | **0.9.2** | |
| — | zod | 4.6.7 | 4.6.7 | current |
| `bunavel` (own dir) | bunavel | 0.1.0 | **0.2.1** | **0.2.0 is breaking: Bun ≥ 1.5.0 required** ("refuses to start on an older Bun"), multipart `File.type` rules, `%` in params, `bunavel build` makes production builds; 0.2.1 adds a typed client. Its `@types/bun` 1.4.5 pin goes to 1.5.0 |
| — | autocannon | 8.0.0 | **9.0.0** | 9.0.0 (2026-11-06): "update dependencies" (hyperid 3 → 4), "replace deprecated URL parsing", tests moved to `node:test`; no breaking API listed; no GitHub release notes. `@types/autocannon` stays 7.12.7. Used only by `bench.ts` |
| `hyper-express-*` | hyper-express | 7.0.2 | 7.0.2 | current |
| (cloned) | uWebSockets.js | v20.69.0 | **v20.72.0** (GitHub release 2026-11-24) | `hyper-express/package.json`'s `setup` tag |
| `bun-nest` | @nestjs/core (repo root lock) | 12.4.2 | 12.7.6 (`latest`), 11.2.15 (`legacy`) | **not this plan's**: the repo's Nest lock moves under CLAUDE.md "Nest versions" (a new release runs as a matrix column before the lock moves); the check reports it as information |
| (new) | Hyper `core` component | — | 1.4.0 (`hyperjs.ai/r/index.json`); CLI `@usehyper/cli` 1.3.1, `create-hyper` 1.3.1 | §7 |

The brief's figures (hono 5.0.4, hono4 4.13.27, elysia2 rc.10) were a day
old: hono 5.0.5, hono 4.13.28 and elysia 2.0.0-rc.11 were published on
2026-12-22.

## 4. Design: the memory benchmark

### 4.1 Shape of a run

```bash
bun memory.ts                                   # every target and kind, 1M requests, 1 round
bun memory.ts --targets bun-common,hono --kinds json,multipart
bun memory.ts --requests 1000000 --checkpoints 100000,500000 --warmup 10000
bun memory.ts --rounds 3 --json out.json --markdown out.md
bun memory.ts --verify                          # every cell answers right; 2,000 requests each; no readings
bun memory.ts --check                           # the bunnery leak check (§6)
bun memory.ts --plant-leak 64                   # the negative control: every target retains 64 bytes a request
```

Each run goes through the heavy-run wrapper, exclusive (it pins CPU 0 and
loads the others):

```bash
HEAVY_EXCLUSIVE=1 HEAVY_TICKET=<session>-memory /tmp/claude-1000/bunnery-heavy-run.sh \
  nice -n 10 timeout 28800 bun memory.ts --json results/memory.json --markdown results/memory.md > <log> 2>&1
```

One cell, in order:

1. Wait for the load to fall under `--max-load` (as `wrk.ts`), record it.
2. Start the target on CPU 0 (`pin("0", …)`), wait for `READY <port>`, check
   the kind's response (`checkResponse`, the same check `wrk.ts` runs, and
   the refusals for the validated kinds).
3. **start**: idle 1 s, read (no GC), then read after GC.
4. **warm-up**: drive `--warmup` requests (10,000), read immediately, read
   after GC. This is the baseline of every slope (JIT, route caches and
   pools filled).
5. Drive to each checkpoint in turn (100k, 500k, 1M **total** after the
   warm-up), each time: stop the driver, read immediately, read after GC,
   read again after the settle.
6. Record `VmHWM` (the peak over the whole cell), the server's request
   count, the client's count and errors, and the driver's throughput as
   information (it is not the speed comparison's figure: the `response()`
   callback and the pauses change it).
7. Stop the server (SIGTERM), next cell.

Rounds are interleaved by target, as in `wrk.ts`. The default is **one
round** (memory readings vary less than throughput, assumed; PR-M2 measures
the spread over three) and `--rounds 3` for a published table (Q7).

### 4.2 Body kinds

Each kind is one route every target registers in `scenarios/` (added beside
the existing `/json`, `/form`, `/upload`, `/binary`, `/text`, `/xml`), and
one response check. A framework without a built-in parser for a kind is
listed under **Not measured**, as `UNSUPPORTED` does today (XML: everyone but
@bunnery/common and @bunnery/nest; multipart: Express; Hyper: XML).

| Kind | Request | Reply | Notes |
|---|---|---|---|
| `json` | `POST /json {"n":7}` | `{ok, n}` | existing route |
| `xml` | `POST /xml <root><n>7</n></root>` | `{n}` | existing route |
| `urlencoded` | `POST /form a=1&b=two` | the fields | existing |
| `multipart` | `POST /upload`, a field and a 1 KiB file | `{field, size}` | existing |
| `text` | `POST /text`, `text/plain` | `{length}` | existing |
| `binary` | `POST /binary`, 1 KiB octet-stream | `{size}` | existing |
| `json-large` | `POST /json-large`, an array of objects, **about 64 KiB** (Q6) | `{count, sum}` computed from the parsed body, so nothing skips parsing | 64 KiB stays under every default limit (§3.4); a 512 KiB–1 MiB variant needs every target's cap raised to 2 MiB explicitly in its target file, and parses at an estimated ~1k req/s, so 1M of it is 15–20 min per cell |
| `stream-in` | `POST /stream-in`, `Transfer-Encoding: chunked`, 64 KiB in 16 chunks | `{bytes}` counted **while reading the stream**, never buffered whole | `wrk`: the chunk framing pre-encoded in Lua (all bytes sent at once). Each framework's own way to read a body as a stream: Bun.serve/Hono/Elysia `request.body` reader, Hyper `rawBody: true`, Express `req.on("data")`, @bunnery/common `parseBody: false` on the route and `req.request.body` (README: "run with `parseBody: false` and read `req.request` yourself"); the exact per-route spelling for @bunnery/common and Nest is PR-M1's to settle against the README |
| `stream-out` | `GET /stream-out` | 16 × 4 KiB chunks from an async generator | each framework's streaming API: `res.write()`/`res.end()` (@bunnery/common, Express), Hono `stream()`, Elysia `yield`, Hyper `stream()`, `new Response(ReadableStream)` |
| `stream-head` | `HEAD /stream-out` | headers only | finds a stream a framework starts and never cancels: the leak Hono 5.0.5 fixed (GHSA-mw99-gmf7-9h45). Run at 1M like the others; on Hono 5.0.0 it is the planted leak's natural twin (Q9) |
| `stream-abort` (Bun driver) | `GET /stream-out`, the client aborts after the first chunk | — | the classic leak (a producer that never learns its client left). `wrk` cannot abort; a Bun driver can. Proposed at 100k requests (Q10) |
| `stream-in-slow` (Bun driver) | `POST /stream-in` with a real `ReadableStream`, 1 ms between chunks | `{bytes}` | a body that arrives over time; proposed at 100k (Q10) |
| `mixed` | a rotation: `json`, `urlencoded`, `multipart`, `text`, `binary`, `stream-out` in turn, `json-large` one in 20, `xml` where supported | as each | `wrk` `request()` cycles a pre-formatted table; a target's rotation leaves out its unsupported kinds, and the report lists each target's rotation (Q11) |

### 4.3 The driver

`benchmarks/lib/count.lua` (generated per run like `wrk.ts`'s scripts):

```lua
-- One quota per thread; the last thread takes the remainder.
local threads = {}
function setup(thread)
  thread:set("id", #threads + 1)
  table.insert(threads, thread)
end
function init(args)
  quota = tonumber(args[1]); count = 0; errors = 0
  requests = {}            -- filled from the kind's table: wrk.format(method, path, headers, body)
  for i, r in ipairs(KIND) do requests[i] = wrk.format(r.method, r.path, r.headers, r.body) end
  n = 0
end
function request() n = n % #requests + 1; return requests[n] end
function response(status, headers, body)
  count = count + 1
  if status >= 400 then errors = errors + 1 end
  if count >= quota then wrk.thread:stop() end
end
function done(summary, latency, requests) -- per-thread counts for the orchestrator
  for _, t in ipairs(threads) do io.write(string.format("COUNT %d %d\n", t:get("count"), t:get("errors"))) end
end
```

Run as `wrk -t2 -c64 -d3600s --timeout 10s -s count.lua <url> -- <quota>`,
pinned to the cores other than CPU 0. Between checkpoints the driver is a
fresh `wrk` process with the next quota (the connections reopen; a framework
that keeps per-connection state shows it at each checkpoint, which is
wanted). The Bun driver (`benchmarks/lib/drive.ts`) runs the same contract
(`--count`, `--connections`) for the two Bun-only kinds.

### 4.4 The control channel

`scenarios/shared.ts` `serve()` gains, only when `BENCH_CONTROL=1` (so
`wrk.ts` and `coldstart.ts` cells are unchanged byte for byte in behaviour):

```ts
/** Answers `mem` and `mem gc` lines on stdin with one `MEM {json}` line. */
function control(): void {
  void (async () => {
    // In Bun, `console` is an async iterable of stdin's lines.
    for await (const line of console) {
      if (!line.startsWith("mem")) continue;
      if (line === "mem gc") { Bun.gc(true); await Bun.sleep(0); Bun.gc(true); }
      const h = heapStats();
      console.log(`MEM ${JSON.stringify({
        process: process.memoryUsage(),
        jsc: { heapSize: h.heapSize, heapCapacity: h.heapCapacity, extraMemorySize: h.extraMemorySize,
               objectCount: h.objectCount, protectedObjectCount: h.protectedObjectCount,
               objectTypeCounts: h.objectTypeCounts },
        allocator: memoryUsage(),            // bun:jsc
        served: globalThis.__benchServed ?? null,
      })}`);
    }
  })();
}
```

`/proc` readings are taken by the orchestrator, not the server. The server's
request count: a `Bun.serve` wrapper cannot see every framework's
requests uniformly (Express and Nest listen through their own adapters), so
the count comes from the kind's handler (`globalThis.__benchServed++`, one
increment in each handler of the memory routes only), and `null` where a
target cannot. `hyper-express/scenarios.mjs` gets the Node twin
(`readline` on stdin, `global.gc` behind `--expose-gc`,
`v8.getHeapStatistics()`).

**The planted leak** (`BENCH_PLANT_LEAK=<bytes>`): `shared.ts` exports
`plant(bytes)`, which every memory route calls; it pushes a fresh string of
`bytes` length onto a module array. It is the negative control of §5 and
§6, and is off unless the variable is set.

### 4.5 What a cell records

```jsonc
{
  "target": "bun-common", "mode": "plain", "kind": "json",
  "requests": { "client": 1000064, "server": 1000040, "errors": 0, "non2xx": 0 },
  "throughput": 81234,                     // information only
  "readings": [
    { "at": "start",  "gc": false, "proc": { "VmRSS": …, "VmHWM": …, "RssAnon": …, "Pss_Anon": …, "Anonymous": … },
      "process": { … }, "jsc": { "heapSize": …, "objectCount": … }, "allocator": { … } },
    { "at": "start",  "gc": true, … },
    { "at": "warmup", "gc": false, … }, { "at": "warmup", "gc": true, … }, { "at": "warmup", "gc": "settled", … },
    { "at": 100000, … }, { "at": 500000, … }, { "at": 1000000, … }
  ],
  "verdict": { "leak": false, "heapPer100k": 1234, "objectsPer100k": 3, "rssPer100k": 0, "growers": [] },
  "load": { "start": 2.1, "end": 3.4, "waited": 0 },
  "versions": { … }, "behind": { "hono": "5.0.5" }
}
```

### 4.6 The report

- **Memory after N requests (post-GC, settled RSS, MB)**: rows targets,
  columns kinds, one table per checkpoint (100k, 500k, 1M), the start and
  warm-up rows as context.
- **Heap after GC (MB) and objects**: the same shape from `heapSize` and
  `objectCount`.
- **Peak (`VmHWM`) per cell.**
- **Leak verdict per cell**: `ok`, `settling` or `LEAK` with bytes per
  request, and for a `LEAK` the top 10 object types that grew.
- **Not measured**, as `wrk.ts`.
- The header: Bun revision, CPU, request counts, versions and what is behind.

## 5. Design: the leak verdict

Signals, all **post-GC**: `jsc.heapSize`, `jsc.objectCount`, and
`Pss_Anon` after the settle (RSS). Checkpoints `W` (warm-up), 100k, 500k,
1M. Per 100k requests:

- `g1 = (X(500k) − X(100k)) / 4`, the early slope;
- `g2 = (X(1M) − X(500k)) / 5`, the late slope;
- `tol = max(abs, rel × X(100k))`.

| Verdict | Rule |
|---|---|
| `LEAK` | `g2 > tol` **for the heap or the object count** (RSS alone never makes a leak: the allocator keeps pages, §3.2) |
| `settling` | `g1 > tol` and `g2 ≤ tol`: it grew and stopped (a cache filling, a pool growing to its size) |
| `rss-growth` | heap and objects flat, RSS `g2 > tol_rss`: reported, not a leak; points at native memory (buffers, sockets) or fragmentation, investigated by hand |
| `ok` | otherwise |

Starting tolerances, to be **calibrated in PR-M2** and written into the
plan's evidence: heap `abs = 256 KiB` per 100k (2.6 bytes a request),
`rel = 1%`; objects `abs = 1,000` per 100k; RSS `abs = 2 MiB` per 100k,
`rel = 2%`. Calibration: three rounds of `bun-serve` (the floor, assumed
leak-free) on every kind, then `tol = max(starting value, 3 × the largest
|g2| seen)`; then the planted leak at 64, 16 and 8 bytes per request. The
plan's claim is the smallest planted size that is flagged on every kind
(expected about 8–16 bytes a request; assumed, not measured). A leak of 8
bytes a request is 8 MB over 1M requests.

`bytesPerRequest = (heapSize(1M) − heapSize(500k)) / 500k` is printed for
every cell, so a reader sees the size of what was judged.

## 6. Design: the pass/fail leak check for bunnery

`bun memory.ts --check` runs @bunnery/common and @bunnery/nest (Q12: add
`bun-serve` as the control in the same run) on every kind they support, at
**200k** requests with checkpoints 50k, 100k, 200k after a 10k warm-up, and
exits 1 on any `LEAK` (the late slope is 100k→200k), printing the cell, the
bytes a request and the growing object types. `settling` passes with a
note; `rss-growth` passes with a warning.

- **Self-test first.** Before the real cells, `--check` runs `bun-serve`
  with `--plant-leak 64` on `json` (about 40 s, estimated) and **fails the
  whole run if that cell is not flagged**: a check that cannot see a planted
  leak proves nothing.
- **When it runs** (Q13): once per merge window, and on any PR touching
  `packages/common/lib/{BunRequest,BunResponse,BunRouter,BunHttpAdapter}.ts`,
  `lib/multipart/**`, body parsing, or `packages/nest/lib/BunHttpAdapter.ts`.
  Through the wrapper, exclusive.
- **Not in `bun test`.** It needs a pinned core, a native driver and minutes;
  CLAUDE.md's heavy rules apply. Its pure parts (the verdict, the Lua
  generation, `/proc` parsing) are unit-tested in `bun test` (§11).
- **Is it a "speed comparison"?** It times nothing and compares no rival,
  so it is proposed as a test the agents may run (Q14). The full memory
  sweep compares frameworks, so it is treated as a benchmark run: the
  maintainer's yes before each run, as CLAUDE.md says for speed comparisons.

## 7. Design: Hyper as a target

### 7.1 Layout

```
benchmarks/hyper/
  package.json        private; devDependencies "@types/bun": "1.5.0" (exact),
                      "@usehyper/cli": "1.3.1" (exact, for `hyper diff/update`),
                      "zod": "4.6.7" (exact, for the validated route); trustedDependencies: []
  bun.lock
  tsconfig.json       Hyper's own options (strict, noUncheckedIndexedAccess,
                      exactOptionalPropertyTypes, verbatimModuleSyntax,
                      allowImportingTsExtensions, module preserve) and paths
                      "@hyper/*": ["./src/hyper/*", "./src/hyper/*/index.ts"]
  hyper.config.json   as `hyper init` wrote it
  hyper.lock.json     core 1.4.0, a SHA-256 per file
  LICENSE-hyper       Hyper's MIT licence, copied from the repo (the vendored files carry no header)
  README.md           what it is, how it was made, how to update it (§7.3)
  src/hyper/core/**   vendored, never edited by hand
  scenarios.ts        the shared route set as a Hyper app, `serve(app, { port: 0 })`, then `serve()` from ../scenarios/shared
```

The same reasons as `bunavel/`: its own `tsconfig.json` (Hyper's flags are
stricter than `tsconfig.base.json` in places, and the vendored source must
compile under the options it was written for), its own lock, served from its
own directory (`OWN_DIRECTORY["hyper"] = "hyper"` in `wrk.ts`). The root
`bunfig.toml` gets `benchmarks/hyper/src/hyper/**` in `[lint]`
`ignorePatterns` and in `[fmt]`'s ignore, so the repo's formatter never
rewrites vendored code (a reformatted file no longer matches its lock hash).

### 7.2 The target

`benchmarks/hyper/scenarios.ts` registers what every target does: `/static`,
`/user/:id`, `/assets/*`, three `/mw` middleware, `/mw/hit`, `/json`,
`/form`, `/upload`, `/binary`, `/text`, `/async`, `/headers`, the validated
route with `{ body: ValidatedBody, query: ValidatedQuery }`, the 1,000
`/r<i>/:id` routes, and the memory routes. `UNSUPPORTED.hyper = { xml: "no
built-in XML parser" }`. Label "Hyper". Modes: all four (`plain`, `aot`,
`compiled`, `ordered`), compiled with the repo's `COMPILE_FLAGS`, not `hyper
build`, so every target is built the same way.

Two things to watch, both measured by PR-H2's `--verify`, not assumed:

- Hyper puts the 1,000 param routes in `Bun.serve`'s native `routes` table.
  This repo filed oven-sh/bun#44176 and #44177 on that table (a raw vs
  normalised path; sibling scaling) on 1.4.3; `routes-1000` and
  `param-random` may show it.
- `idleTimeout: 10` is Hyper's default; `wrk` keeps connections busy, so it
  should not cut them.

### 7.3 Pinning and updating the copy

- **Made with** (recorded in `benchmarks/hyper/README.md`):
  `bun create hyper@1.3.1 hyper-app --template minimal --dir . --yes
  --no-install --no-git --no-agent-rules` in a scratch folder (long flags:
  `-y` is refused by `bun create`, §3.5), then `src/hyper/`,
  `hyper.config.json` and `hyper.lock.json` copied in.
- **Pinned by** `hyper.lock.json`. A test (§11) recomputes every file's
  SHA-256 and fails on a mismatch, so a hand edit or a formatter shows.
- **Updated by** `bunx hyper update core` in `benchmarks/hyper/` (the CLI
  pinned in its `package.json`), which rewrites the files and the lock; the
  diff and the new version land in one commit.
- **Behind?** `versions.ts` reads `https://hyperjs.ai/r/index.json` and
  compares `components[name="core"].version` with the lock's.

## 8. Design: every compared library at its latest, and a check that warns

### 8.1 The update (PR-V1)

| Where | Change |
|---|---|
| `benchmarks/package.json` | `hono` `^5.0.5`, `elysia` `^1.4.34`, `elysia2` `npm:elysia@2.0.0-rc.11` (exact, as now), `express` `^5.3.0`, `@hono/zod-validator` `^0.9.2`, `autocannon` `^9.0.0`. **`hono4` unchanged** (Q8) |
| `benchmarks/bun.lock` | a plain `bun install` there (a range change needs the lock rewritten, CLAUDE.md "A frozen install does not prove…"), committed with the manifest |
| `benchmarks/bunavel/package.json` | `bunavel` `0.2.1`, `@types/bun` `1.5.0`; its lock |
| `benchmarks/hyper-express/package.json` | `setup` clones `v20.72.0` |
| `wrk.ts` `versionOf` list | adds `bunavel`, `hyper-express` and Hyper's core version from its lock |
| README, `site/src/performance.ts` `method` | the versions named there change only with a new run (§9) |

Verified, before the commit, with `bun wrk.ts --verify`-style checks: every
target answers every scenario right (no timing). Today `wrk.ts` has no
`--verify`; PR-M0 adds one (start, `checkResponse`, refusals, stop; no
`wrk`). Typecheck: `bun scripts/typecheck.ts` (bunavel 0.2's types, Elysia
rc.11's).

### 8.2 The check (`benchmarks/versions.ts`)

```bash
bun versions.ts            # table; exit 0, warnings on stderr
bun versions.ts --strict   # exit 1 when anything compared is behind
bun versions.ts --json
```

One table of what is compared, each with where its version is read and
which tag it follows:

```ts
const COMPARED = [
  { name: "hono", alias: "hono", dir: ".", tag: "latest" },
  { name: "hono", alias: "hono4", dir: ".", frozen: "router-guard's baseline (baselines/router.json) was recorded on it" },
  { name: "elysia", alias: "elysia", dir: ".", tag: "latest" },
  { name: "elysia", alias: "elysia2", dir: ".", tag: "rc" },
  { name: "express", dir: ".", tag: "latest" },
  { name: "@hono/zod-validator", dir: ".", tag: "latest" },
  { name: "zod", dir: ".", tag: "latest" },
  { name: "autocannon", dir: ".", tag: "latest" },
  { name: "bunavel", dir: "bunavel", tag: "latest" },
  { name: "hyper-express", dir: "hyper-express", tag: "latest" },
  { name: "uWebSockets.js", source: "github:uNetworking/uWebSockets.js", read: "hyper-express/package.json setup" },
  { name: "hyper core", source: "https://hyperjs.ai/r/index.json", read: "hyper/hyper.lock.json" },
  { name: "@nestjs/core", dir: "..", tag: "latest", info: "the repo's Nest lock moves under CLAUDE.md 'Nest versions'" },
] as const;
```

- Installed versions from each directory's `node_modules/<name>/package.json`
  (as `versionOf`), falling back to its `bun.lock`.
- Registry: `GET https://registry.npmjs.org/<name>` with
  `Accept: application/vnd.npm.install-v1+json` (the abbreviated document,
  a few KB), a 3 s timeout, no retries; offline means "not checked", never
  a failure. A generic `User-Agent`.
- Comparison by semver precedence, prereleases included (`2.0.0-rc.7` <
  `2.0.0-rc.11`; numeric identifiers compare as numbers). `Bun.semver.order`
  does this.
- **`wrk.ts`, `coldstart.ts` and `memory.ts` call it at start**, print one
  warning line per library behind (`warn: hono 5.0.0 is behind 5.0.5
  (latest)`), and record `behind` in their JSON, so a published table can
  say "Hono 5.0.0 (5.0.5 available)". `--no-version-check` skips it.
- Not in any gate by default (a release upstream must not fail our PRs);
  `--strict` is for the moment before a published run (§9).

## 9. How results reach the README and the site

1. A run writes `benchmarks/results/memory.json` and `memory.md` (the
   machine, Bun revision, versions, `behind`, request counts, load).
2. `benchmarks/README.md` gets a section "Memory benchmark (`memory.ts`)":
   what is read and why, the checkpoints, the GC, the verdict and its
   tolerances, the driver and its count precision, how to run it, the
   runtime, and the link to `results/memory.md`. The "**Memory.**" paragraph
   of the `wrk.ts` section points at it ("the peak under a timed run; for
   memory after a fixed number of requests see …").
3. `site/src/performance.ts` keeps being hand-edited from a run, as its
   header asks. `bun memory.ts --site results/memory.json` prints a
   `ScenarioGroup` literal to paste and review:
   - heading "Memory after a million requests";
   - one chart per kind the maintainer picks (proposal: JSON, multipart,
     the mixed rotation), `unit: "MB"`, `higherIsBetter: false`, post-GC
     settled RSS (or `Pss_Anon`, Q15), bunnery's row `ours: true`;
   - a `limits` line for every kind where bunnery uses more memory than the
     median of the others, and for any `LEAK` verdict of ours (there should be
     none: the check of §6 runs first);
   - `method` gains the memory method in one sentence and the versions.
   Then `cd site && bun run build`, and the deploy after merge with the
   maintainer's yes (CLAUDE.md "The documentation site").
4. The site's text stays free of plan references (CLAUDE.md "No internal
   references in public documentation"): "measured after 1,000,000 requests,
   after a full garbage collection", never a section number.

## 10. PRs in order

Small and ordered; each lands with its README text. Nothing here touches a
published package, so `docsSync.ts` and the skill are unaffected (it checks
packages); `scripts/typecheck.ts`, `cd benchmarks && bun run lint && bun run
format:check` and the new unit tests are each PR's gate.

| PR | What | Runs needed (each with the maintainer's yes where it is a benchmark) |
|---|---|---|
| **PR-V1** | Update every compared library (§8.1), `hono4` excepted; bunavel 0.2.1; uWS v20.72.0 | `--verify` only (correctness, no timing); typecheck |
| **PR-V2** | `versions.ts` (§8.2) and its unit tests; `wrk.ts`/`coldstart.ts` call it and record `behind` | none (unit tests with a fake fetch) |
| **PR-M0** | Move `wrk.ts`'s shared machinery (targets, labels, `UNSUPPORTED`, `pin`, `startTarget`, `startCommand`, `checkResponse`, the Lua writers, `versionOf`, load waiting) into `benchmarks/lib/`, no behaviour change; add `wrk.ts --verify` | `--verify`; a `--dry-run` listing identical before and after |
| **PR-H1** | Vendor Hyper in `benchmarks/hyper/` (§7.1), its lock-hash test, its tsconfig in `scripts/typecheck.ts`, the bunfig ignores | none |
| **PR-H2** | Hyper as a target in `wrk.ts` and `coldstart.ts` (all modes), the README's target lists | `--verify` on Hyper; one `wrk.ts --targets hyper,hono` run **only with the maintainer's yes** |
| **PR-M1** | The memory routes in every target (`/json-large`, `/stream-in`, `/stream-out`, HEAD), the control channel and the planted leak in `shared.ts` and `hyper-express/scenarios.mjs`, the per-target streaming idioms | `--verify` of the new routes |
| **PR-M2** | `memory.ts`: the count driver (`wrk` + Lua), readings, checkpoints, JSON and Markdown, the verdict; calibration runs into the plan's `evidence/` (three rounds of `bun-serve`, the planted leak at 64/16/8 bytes) | calibration: ~1 h exclusive (estimate), with the maintainer's yes |
| **PR-M3** | The Bun driver and the two Bun-driven kinds (`stream-abort`, `stream-in-slow`), `--driver oha` | `--verify` |
| **PR-M4** | `--check` (§6) with its self-test; the trigger list in `docs/agentic-setup.md` or CLAUDE.md (Q13) | one `--check` run (~7 min) |
| **PR-R1** | The first full sweep, `results/memory.{json,md}`, the README section; issues filed for any leak found (ours on `bunnery/bunnery`, a third party's in its repository, per the standing rules) | the sweep, ~2 h a round (estimate), with the maintainer's yes |
| **PR-S1** | `--site`, and the site's memory group | `cd site && bun run build`; deploy after merge, asked |

## 11. Tests that must exist

In a new `benchmarks/__tests__/` run by a `test` script in
`benchmarks/package.json` (`bun test`), light, none starting a load:

| Test | What it proves | Negative control |
|---|---|---|
| `verdict.test.ts` | the rules of §5 on synthetic readings: flat → `ok`; linear growth past `tol` → `LEAK` with the right bytes a request; growth that stops → `settling`; RSS-only growth → `rss-growth` | a series 1 byte under `tol` per 100k is `ok`, 1 byte over is `LEAK` |
| `countLua.test.ts` | the generated Lua parses (`luac -p` if present, else skipped visibly) and splits the quota so the threads' quotas sum to N | a quota of N−1 fails the sum |
| `procParse.test.ts` | `status` and `smaps_rollup` parsing on recorded samples; a missing `/proc` gives `undefined`, not 0 | a sample with `Pss_Anon` missing (older kernel) reads `undefined` |
| `versions.test.ts` | behind / current / prerelease order (`rc.7` < `rc.11`) / frozen / offline (a fetch that throws ⇒ "not checked", exit 0) / `--strict` exit 1 | a fake registry one patch ahead must produce the warning |
| `hyperLock.test.ts` | every file under `hyper/src/hyper/` matches its SHA-256 in `hyper.lock.json`, and every lock entry exists | a copy with one byte changed fails |
| `control.test.ts` | a tiny target using `serve()` with `BENCH_CONTROL=1` answers `mem` and `mem gc` with the documented fields; without the variable it reads nothing from stdin | `BENCH_PLANT_LEAK=1024`: 100 requests through `fetch()` raise `objectCount` and `heapSize` past the no-leak run's |

And the run-time self-test of `--check` (§6), which is the negative
control of the whole method: a planted 64-byte leak must be flagged, or the
run fails.

## 12. Open questions

1. Where the plan lives: `docs/plans/memory-benchmark/` (where it is now), or a
   `benchmarks` main plan with this as a sub-plan?
2. The script's name: `memory.ts` (proposed), `leaks.ts`, or a `--memory`
   mode of `wrk.ts`? A separate script keeps `wrk.ts`'s timed method
   unchanged.
3. The driver: `wrk` + Lua counter as default (proposed), with `oha`
   optional; or require `oha` (exact counts, but a cargo install the repo
   does not declare today)?
4. The control channel: stdin/stdout lines (proposed), a SIGUSR2 signal, or
   an admin route?
5. May PR-M2 try `Bun.shrink()` and allocator settings (mimalloc purge
   delay) to make post-GC RSS meaningful, or report RSS as it is?
6. The large JSON: ~64 KiB under every default limit (proposed), or 512 KiB–1
   MiB with every target's cap raised to 2 MiB (an estimated 15–20 min per
   cell at 1M)? Or both, the large one at 100k?
7. Rounds: one by default and three for a published table (proposed)?
8. `hono4`: keep it frozen at 4.12.21 for `router-guard.ts` (proposed), or
   bump it to 4.13.28 and re-record `baselines/router.json` (a speed run that
   needs your yes)?
9. Keep `stream-head` (the HEAD-on-a-stream leak) as its own kind
   (proposed)?
10. The two Bun-driven kinds (`stream-abort`, `stream-in-slow`) at 100k:
    in the first version, or later?
11. The mixed rotation: per target without its unsupported kinds (proposed),
    or only the kinds every target supports (no XML, no multipart)?
12. The leak check's targets: @bunnery/common and @bunnery/nest, plus
    `bun-serve` as a control in the same run?
13. When the leak check runs: per merge window and on PRs touching request or
    response handling (proposed)? Where the trigger list is written?
14. May agents run `--check` without asking, as a test (it times nothing and
    compares no rival), while every full sweep needs your yes?
15. The site's memory figure: post-GC settled RSS, `Pss_Anon`, or the JS heap?
    Which kinds get a chart?
16. Hyper's modes: all four like the others (proposed), or `plain` only until
    it is understood?
17. Publish a "versions behind" line in a published table, or refuse to
    publish (`--strict`) while anything compared is behind?

## 13. Estimates

**Runtime per cell** (estimates from the 2026-12-09 site figures, e.g.
@bunnery/common ~84k req/s on `json`, and the older 4-CPU body table for
ratios; nothing measured for this plan): fixed costs ~13 s a cell (start
~1 s; five reading points × (two GCs + a 2 s settle)); driving time =
1.01M ÷ throughput.

| Kind | Throughput (estimate) | 1M cell |
|---|---|---|
| json, text, urlencoded, binary | 30k (Express) – 90k req/s | 25–50 s |
| multipart | 10k (Nest) – 40k req/s | 40–115 s |
| xml (two targets) | ~60k | ~30 s |
| stream-in / stream-out / stream-head | 15k – 50k (unknown) | 35–80 s |
| json-large (64 KiB) | 3k – 8k (unknown) | 2.5–6 min |
| mixed | ~20k – 40k | 40–65 s |

**A full sweep**: 10 targets × 11 `wrk` kinds ≈ 100 cells after the
unsupported ones (XML on two targets only, multipart not on Express),
roughly 85 cells × ~50 s + 10 × ~4 min ≈ **1.9 h a round** (≈ 6 h at three
rounds), plus the Bun-driven kinds at 100k (~10 min). Exclusive the whole
time.

**The leak check**: 2 targets (+ the control) × ~10 kinds at 200k, ~15 s a
cell and ~60 s for `json-large`, plus the 40 s self-test: **~7 min**.

**Build time** (agent-hours, estimates): PR-V1 2–3 h (bunavel 0.2 and
Elysia rc.11 may need target edits); PR-V2 3 h; PR-M0 4 h; PR-H1 2 h;
PR-H2 3 h; PR-M1 6 h (eight targets' streaming idioms); PR-M2 8 h plus the
calibration; PR-M3 4 h; PR-M4 2 h; PR-R1 2 h plus the sweep; PR-S1 2 h.
About **40 agent-hours** in all, and about 10 h of exclusive machine time
across the runs.

## 14. Risks

- **Post-GC RSS is not a leak signal on its own** (§3.2). Leading with the
  JS heap means a leak outside the JS heap (native buffers, a socket never
  closed, an uncollected `ArrayBuffer` held natively) shows only as
  `rss-growth`, which is investigated by hand, not failed.
- **The measuring changes what is measured.** `wrk`'s `response()` callback
  lowers the client's rate; the pauses at checkpoints let idle-time work run
  (GC, timers). Both are the same for every target; the report says so.
- **`stream-in` through `wrk` is not a slow stream**: the chunked bytes
  arrive at once. `stream-in-slow` (Bun driver) is the real one.
- **Count precision**: up to `-c` extra requests per checkpoint (0.0064% at
  1M); the server's count is reported.
- **Hyper moves fast** (create-hyper 1.0.0 to 1.3.1 between 2026-12-21 and
  12-22; core 1.4.0): results go stale quickly; `versions.ts` says so.
- **bunavel 0.2.0 and Elysia rc.11** may change behaviour the targets rely
  on; `--verify` catches a wrong answer, not a slower one.
- **Updating Hono** removes a known HEAD-stream leak from the measured
  version, so the "before" can only be shown by pinning 5.0.0 on purpose
  (a demo of `stream-head`, not a published figure).
- **Machine sharing**: hours of exclusive runs block other sessions' heavy
  jobs; the wrapper's alternation keeps ordinary jobs moving, slowly.
- **`/proc` and `taskset` are Linux-only**; the benchmark stays Linux-only,
  as `wrk.ts` is.

## 15. Docs to update

- `benchmarks/README.md`: the "Memory benchmark" section; the `wrk.ts`
  "**Memory.**" paragraph pointing at it; Hyper in the intro list, Setup
  (`(cd hyper && bun install --frozen-lockfile)`), and the scenario tables'
  "Not measured" (XML); the versions; `versions.ts`.
- `benchmarks/hyper/README.md`: what it is, how it was made, how to update.
- `site/src/performance.ts`: the memory group, `method`, `measured` (PR-S1).
- CLAUDE.md: the bench directories needing `bun install --frozen-lockfile`
  (add `benchmarks/hyper/`), the typecheck project list, and the leak
  check's trigger list (Q13).
- `docs/plans/README.md`: the plan's row.
- No package README or skill file changes (no published package changes).
