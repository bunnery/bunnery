# Code patterns under Bun's `--aot`

Measured 2026-12-09 on one machine: an 11th Gen Intel Core i9-11900H
(16 threads), Linux 7.0.0 x86_64, Bun **1.4.6-canary.1+b05d24ecf**.

Each pattern is a small program that does one operation in a loop: the
pattern a codebase commonly uses (marked "current") and one or more
candidates that compute the same result. They are the evidence behind
[`docs/aot-fast-paths.md`](../../docs/aot-fast-paths.md).

Produced in `benchmarks/` by:

```bash
bun aot-patterns/run.ts --runs 5 --cpu 0 --build-dir <dir> \
  --json results/aot-patterns.json --markdown <file>
```

- **Modes.** JIT is `bun <variant>.ts`. Compiled is the executable
  `bun build --compile --aot <variant>.ts` produced.
- **Runs.** Each cell is the median of 5 runs. Every run is a fresh process,
  pinned to CPU 0 with `taskset`, and the runs of a pattern's variants and
  modes are interleaved. Within a run, the harness (`aot-patterns/harness.ts`)
  warms up for 800 ms, then times five 300 ms windows and reports their
  median. `AOT_PATTERNS_WARMUP_MS` and `AOT_PATTERNS_WINDOW_MS` change them.
- **Checks.** Every variant of a pattern prints a checksum of its results, and
  the run fails when two variants of one pattern disagree. So a candidate is
  only listed when it computes what the current pattern does.
- **Report columns.** *Full speed* is `bun check --aot --explain=json`'s
  count of property accesses at full speed in the variant's file, out of
  those counted. *Warnings* is its `warn:` entries. *Causes* counts its
  entries by `why`.
- **Machine state.** Both batches ran under the repository's heavy-run
  wrapper with nothing else running (`HEAVY_EXCLUSIVE=1`).

A pattern is recommended only when the candidate is at least as fast under
the JIT (within noise) and faster compiled, or at full speed where the current
pattern is not. The verdict below each table says which.

## Batch 1


### array-callback

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `some` (current): `list.some((entry) => matches(origin, entry))`. | 33.7 M | — | 85.3 M | — | 2.53× | 6/6 | 0 | property-read 2 |
| `for-of`: a `for…of` loop. | 41.8 M | +24% | 76.0 M | −11% | 1.82× | 7/7 | 0 | property-read 2 |

**Verdict.** Mixed: the loop is faster under the JIT and slower compiled. Not recommended either way.

### array-map

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `map` (current): `routes.map((r) => summary(r))`. | 17.4 M | — | 21.0 M | — | 1.21× | 9/9 | 0 | property-read 2 |
| `push-loop`: push into a new array in a `for…of` loop. | 16.8 M | −3% | 16.9 M | −19% | 1.00× | 10/10 | 0 | property-read 2 |

**Verdict.** The current pattern wins: pushing in a loop is slower in both modes.

### assign-update

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `object-assign` (current): `this.options = Object.assign(this.options, patch)`. | 20.4 M | — | 20.1 M | — | 0.98× | 8/8 | 0 | property-read 2 |
| `per-field-in`: assign each known field the patch names (`in`). | 159.0 M | +679% | 142.3 M | +608% | 0.90× | 19/19 | 0 | property-read 2 |
| `per-field-own`: assign each known field the patch has as its own property. | 96.9 M | +375% | 134.9 M | +571% | 1.39× | 16/19 | 0 | (unranked) 3, property-read 2 |

**Verdict.** Recommended: assign each field. `in` is the fastest; `Object.hasOwn` matches `Object.assign`'s own-property rule exactly and is still far faster.

### clone

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `structured` (current): `structuredClone(entry)`. | 535 k | — | 527 k | — | 0.99× | 9/9 | 0 | checked-result 0, property-read 2 |
| `explicit`: a copy function naming every field. | 38.1 M | +7022% | 117.8 M | +22236% | 3.09× | 14/14 | 0 | property-read 2 |

**Verdict.** Recommended: an explicit copy function, for values whose shape is known.

### delete-field

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `delete` (current): `delete session.token`. | 107.2 M | — | 93.9 M | — | 0.88× | 8/9 | 1 | changed-shape 1, property-read 2 |
| `assign-undefined`: `session.token = undefined`. | 207.7 M | +94% | 130.9 M | +39% | 0.63× | 9/9 | 0 | property-read 2 |

**Verdict.** Recommended: `= undefined`. It also clears the report's warning.

### expose-builtin

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `pass-own` (current): `new Response(body, this.options)`, the object itself. | 7.5 M | — | 7.9 M | — | 1.05× | 7/13 | 1 | exposed-object 4, (unranked) 3, call-result 0, property-read 2 |
| `pass-copy`: hand `new Response()` a fresh literal of the fields. | 7.5 M | +1% | 13.5 M | +72% | 1.80× | 8/18 | 0 | (unranked) 2, call-result 0, property-read 2, exposed-object 4, missing-field 4 |

**Verdict.** Compiled only: a fresh literal is +72% compiled and the same under the JIT.

### freeze-once

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `frozen` (current): `Object.freeze()` the configuration once. | 281.3 M | — | 130.2 M | — | 0.46× | 8/8 | 0 | property-read 2 |
| `plain`: the same objects, not frozen (readonly in the type only). | 281.9 M | +0% | 130.5 M | +0% | 0.46× | 8/8 | 0 | property-read 2 |

**Verdict.** No difference: freezing once costs nothing to read.

### freeze-per-op

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `spread-freeze` (current): `Object.freeze({ ...winner, ...overrides })`. | 24.1 M | — | 54.2 M | — | 2.25× | 18/23 | 1 | changed-shape 4, checked-keys 1, property-read 2 |
| `literal-freeze`: an explicit literal, still frozen. | 24.7 M | +2% | 44.3 M | −18% | 1.80× | 17/17 | 0 | property-read 2 |
| `literal`: an explicit literal, not frozen (readonly in the type). | 172.4 M | +615% | 89.2 M | +65% | 0.52× | 17/17 | 0 | property-read 2 |

**Verdict.** Recommended: build the literal and leave it unfrozen. Freezing per operation is the cost, whatever the literal.

### int32

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `number` (current): `number` fields. | 11.9 M | — | 13.9 M | — | 1.17× | 13/13 | 0 | property-read 2 |
| `int32`: `int32` fields from "bun", with `| 0` on each store. | 12.4 M | +4% | 17.8 M | +28% | 1.44× | 13/13 | 0 | property-read 2 |

**Verdict.** Small: +4% under the JIT, +28% compiled. Worth it in counter or parser loops only.

### json-boundary

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `direct` (current): parse each body and use what `JSON.parse` returned. | 3.0 M | — | 4.1 M | — | 1.40× | 10/18 | 0 | builtin-result 8, call-result 0, property-read 2 |
| `copied`: parse, copy into the program's own objects once, then use. | 2.7 M | −9% | 3.3 M | −20% | 1.24× | 17/27 | 0 | builtin-result 14, call-result 0, exposed-object 2, property-read 2 |

**Verdict.** The current pattern wins: copying a body that is read once adds work in both modes.

### json-once

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `direct` (current): bodies parsed once, the parsed objects read on every call. | 27.1 M | — | 46.9 M | — | 1.73× | 11/19 | 0 | builtin-result 8, call-result 0, property-read 2 |
| `copied`: bodies parsed once and copied once into one shape. | 47.3 M | +75% | 46.3 M | −1% | 0.98× | 18/28 | 0 | builtin-result 14, call-result 0, exposed-object 2, property-read 2 |

**Verdict.** Mixed: +75% under the JIT, −1% compiled. Not recommended for the compiled build's sake.

### late-fields

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `empty-literal` (current): `options = {}`, fields added when first set. | 107.9 M | — | 92.5 M | — | 0.86× | 8/8 | 0 | property-read 2 |
| `declared`: every field declared up front, as undefined. | 268.0 M | +148% | 163.3 M | +77% | 0.61× | 7/7 | 0 | property-read 2 |

**Verdict.** Recommended: declare every field up front.

### merge-options

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `spread` (current): `{ ...DEFAULTS, ...options }` on every call. | 16.3 M | — | 34.3 M | — | 2.10× | 8/9 | 0 | checked-keys 1, property-read 2 |
| `assign`: `Object.assign({}, DEFAULTS, options)` on every call. | 9.8 M | −40% | 116.8 M | +241% | 11.89× | 8/10 | 1 | changed-shape 1, checked-keys 1, (unranked) 0, property-read 2 |
| `class`: a class whose constructor assigns every field. | 123.8 M | +658% | 96.9 M | +183% | 0.78× | 15/15 | 0 | property-read 2 |
| `literal`: an explicit literal naming every field. | 126.3 M | +673% | 109.4 M | +219% | 0.87× | 16/16 | 0 | property-read 2 |

**Verdict.** Recommended: an explicit literal (or a class). `Object.assign` is fast compiled but the slowest under the JIT.

### mono-helper

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `shared-helper` (current): one helper over a structural type, called with every kind. | 104.2 M | — | 105.6 M | — | 1.01× | 9/9 | 0 | property-read 2 |
| `per-type`: one helper per kind (each call site sees one shape). | 108.8 M | +4% | 107.1 M | +1% | 0.98× | 15/15 | 0 | property-read 2 |
| `read-then-share`: read the two fields where the kind is known, share only the arithmetic. | 112.9 M | +8% | 108.4 M | +3% | 0.96× | 15/15 | 0 | property-read 2 |

**Verdict.** Small: reading where the kind is known gains +8% / +3%. Hot loops only.

### options-once

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `stored-spread` (current): keep `{ ...DEFAULTS, ...options }` and read it per call. | 220.7 M | — | 282.0 M | — | 1.28× | 10/11 | 0 | checked-keys 1, property-read 2 |
| `normalised-fields`: copy each option into a field of the class, once. | 244.6 M | +11% | 280.3 M | −1% | 1.15× | 15/15 | 0 | property-read 2 |
| `normalised-literal`: one fixed-shape internal object, built once from a literal. | 221.2 M | +0% | 280.2 M | −1% | 1.27× | 18/18 | 0 | property-read 2 |
| `stored-user`: Keep the caller's own object and apply defaults at each read. | 125.9 M | −43% | 130.7 M | −54% | 1.04× | 12/12 | 0 | property-read 2 |

**Verdict.** No meaningful difference among options resolved once. Keeping the caller's object and defaulting per read is the slow choice.

### record-map

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `record` (current): `Record<string, Entry>` filled with computed keys. | 39.7 M | — | 39.2 M | — | 0.99× | 8/10 | 1 | exposed-object 0, computed-name 2, property-read 2 |
| `map`: `Map<string, Entry>`. | 45.0 M | +13% | 36.2 M | −8% | 0.81× | 7/7 | 0 | property-read 2 |
| `null-proto`: `Object.create(null)` as the record, as header and parameter maps are. | 40.0 M | +1% | 35.4 M | −10% | 0.88× | 8/10 | 0 | builtin-result 1, call-result 0, property-read 2, computed-name 1 |

**Verdict.** Mixed: a `Map` is +13% under the JIT and −8% compiled. Choose by API.

### rest-destructure

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `rest` (current): `const { inflate, detectFileType, ...parserOptions } = options`. | 13.7 M | — | 99.0 M | — | 7.23× | 9/9 | 0 | property-read 2 |
| `named`: name the parser's fields in a literal. | 213.2 M | +1458% | 130.8 M | +32% | 0.61× | 12/12 | 0 | property-read 2 |

**Verdict.** Recommended: name the fields.

### then-await

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `then-param` (current): `.then((c) => …)`, the context arriving as the callback's argument. | 6.1 M | — | 11.6 M | — | 1.90× | 9/9 | 0 | property-read 2 |
| `await`: `async`/`await`. | 6.2 M | +2% | 61.9 M | +432% | 9.93× | 9/9 | 0 | call-result 0, property-read 2 |
| `then-closure`: `.then(() => …)`, the context taken from the closure. | 5.4 M | −12% | 11.6 M | −0% | 2.15× | 8/14 | 0 | exposed-object 6, (unranked) 0, property-read 2 |

**Verdict.** Recommended: `async`/`await`. Equal under the JIT, ×5.3 compiled. A closure over the context is the worst choice.

## Batch 2


### builtin-string

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `direct` (current): read `request.url` and use it as the string it is. | 35.5 M | — | 25.2 M | — | 0.71× | 6/6 | 0 | call-result 0, builtin-property 7, property-read 2 |
| `converted`: `String(request.url)` once, where it is read. | 35.4 M | −0% | 43.0 M | +71% | 1.22× | 6/6 | 0 | builtin-property 1, property-read 2 |

**Verdict.** Compiled only: `String(request.url)` is +71% compiled and the same under the JIT.

### pool-define

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `define-property` (current): `Object.defineProperty` a hidden field onto some instances. | 82.0 M | — | 94.6 M | — | 1.15× | 8/10 | 0 | changed-shape 2, property-read 2 |
| `declared-field`: declare the field on the class and assign it. | 280.9 M | +243% | 130.8 M | +38% | 0.47× | 9/9 | 0 | property-read 2 |
| `weakmap`: keep the side value in a `WeakMap` keyed by the instance. | 36.1 M | −56% | 30.5 M | −68% | 0.84× | 7/7 | 0 | property-read 2 |

**Verdict.** Recommended: declare the field on the class. A `WeakMap` side table is slower in both modes.

### pool-mixed

| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `mixed-cast` (current): a parsed value cast to the type and mixed with the program's own objects. | 178.4 M | — | 95.7 M | — | 0.54× | 10/14 | 0 | builtin-result 4, checked-result 0, property-read 2 |
| `boundary-copy`: copy the parsed value into an object of the program's own where it enters. | 194.4 M | +9% | 128.7 M | +34% | 0.66× | 8/8 | 0 | builtin-result 4, property-read 2 |

**Verdict.** Recommended: copy a parsed value into the program's own literal where it joins the program's own objects.
