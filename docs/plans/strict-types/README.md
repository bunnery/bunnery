# Strict types in the shipped code

Status: **plan**, written 2026-12-27 on develop `de07b847f`. Nothing built.
Internal: it cites code and counts freely.

## 1. The rules (the user's, 2026-12-27)

The **shipped code** is every package's `lib/` and @bunnery/ui's `app/`: 1,853
files, 657,425 lines. In it:

- **No `any`.**
- **No type assertion.** `as const` and `as const satisfies …` are fine.
- **No `@ts-ignore`**, and no `@ts-expect-error` that hides an error. There are
  none today.
- **No `unknown`**, except:
  - as the input of a guard or reader that checks a value from outside the
    program and narrows it. That covers a caught error, request JSON,
    `Reflect.getMetadata`, and a type guard's parameter;
  - for an **untyped job's** data and result in @bunnery/jobs (the user's
    ruling, later the same day). That is `define()` with no schema or type
    arguments (its `TData = unknown, TResult = unknown` defaults, and
    `returnValue: TResult | null`), and Nest's untyped `@DefineJob` and
    `@Process`. Typing the job removes it.

  It never appears in a result, option, field or return type otherwise.
  Generics carry the types instead.
- **Non-null `!` is allowed.** The lint experiment (§3.1) confirms none of the
  three rules reports it.
- **Scope:** the shipped code goes into 4.4.0. Tests, examples, docs code,
  benchmarks and scripts follow in 4.4.x. New code is clean from now on.
- **A lint ratchet**, shaped like @bunnery/ui's `KNOWN_HARDCODED` and
  `KNOWN_PHYSICAL` ratchets (§3).

Decisions this plan builds on, all already given:

- `defineByName`, which returns `this`;
- `BunJobsModuleContext`;
- `RuntimeJobDefinition`, the generic visitor entry of `definitions()`;
- mirror-plus-`withQueue` for the API's name-only queues;
- the checked `@DefineJob<TResult>` and `@Process<TResult>`;
- typed metadata readers for Nest's `Reflect.getMetadata`;
- the management API's reads checked by the job's schema;
- `definitions()` widened in 4.4.0.

**The jobs and nest parts start from the bugs agent's
`fix/jobs-api-typed-bunjobs`** (worktree `../bunnery-jobs-api-typed`, two commits
and work in progress, not pushed on 2026-12-27). That branch adds:

- `RuntimeJobDefinition`;
- the generic `queue<TData, TResult>(name)` on `JobsApiContext` and
  `BunJobsModuleContext`;
- the private existential `withQueue`;
- the checked decorators.

Parts P11 and P12 are planned on top of it, never over it. The management
API's internal `BunQueue<any, any, any>` reads are left to P11c.

## 2. The inventory

### 2.1 Method

Three measurements, which agree where they overlap. The scripts are in
`_scratch/bunnery/strict-types/`, and their outputs are in `results/` there.

- **`inventory.ts`**: the syntactic count by area, which is the number the user
  was given. On the shipped code it finds:
  - 6,315 `unknown` (226 of them guard inputs);
  - 395 `any`;
  - 3,993 casts;
  - 0 `@ts-ignore`/`@ts-expect-error`.

  It skips the `.gen.ts` files.
- **`bun lint` with the ratchet's three rules** (§3), `--no-inline-config`, over
  the 1,853 shipped files. This is the ratchet's own count:

  | Rule | Findings |
  |---|---:|
  | `no-restricted-syntax` (the `unknown` selector) | 7,270 |
  | `@typescript-eslint/consistent-type-assertions` | 3,993 |
  | `@typescript-eslint/no-explicit-any` | 395 |
  | **Total** | **11,658, in 922 files** |

  1,262 of the `unknown`s are in three generated route maps
  (`packages/ui/app/{security,jobs,auth}/api/routes.gen.ts`). The untyped-job
  ruling allows 102 more (§2.3), so the ratchet starts at about 11,556.
- **`analyze.ts`**, on TypeScript 6's compiler API. It runs one program per
  package (and one for `app/`), with the package's own `tsconfig.json`. It:
  - classifies every keyword and cast by its syntactic context, and casts by
    their source and target types (`checker.getTypeAtLocation`,
    `isTypeAssignableTo`);
  - splits `unknown`/`any` into **public** and **internal**. Public means
    reachable from a package's explicit `exports` keys (not the `./lib/*`
    deep-import patterns). It walks the exported symbols and the type positions
    of their declarations, which are signatures, fields, heritage, type
    parameters and aliases, without function bodies. Then it follows every type
    reference into the same package's declarations.

  Its not-allowed `unknown` total is 7,345 (1,266 public, 6,079 internal). That
  is the lint count before the reader names were widened (§3.1), which moved 75
  into "allowed". It finds 395 `any` (157 public, 238 internal) and 3,993
  casts. The allowed `unknown`s are 458: 226 guard inputs, 195 promise
  rejection callbacks and 37 `read*`/`parse*` inputs.
- **`dts-scan.ts`**: the built `dts/` reachable from the explicit `exports`
  (`bun run build:types` in all thirteen, every one clean). Declarations show
  what the source scan cannot: **inferred** types. One inferred `any` leaks
  today. @bunnery/auth's `sessionFactors()` has no return annotation, and its
  inferred type carries better-auth's `Record<string, any>`
  (`dts/security/factors.d.ts:94`).

Also measured, the type-aware warnings already on in shipped code:

- **174 uses of an implicit `any`**, from the five `no-unsafe-*` rules (78
  assignment, 32 return, 28 argument, 22 member access, 14 call). They are
  `any` without the keyword.
- **410 `no-unnecessary-type-assertion`.** These casts change nothing and are
  the first, mechanical fix in every part.

### 2.2 Per package

Not counting the generated route maps. "Public" counts the public `unknown`
and `any` keywords. "Dirty" is the number of files with at least one finding.

| Package | `unknown` | `any` | Casts | Total | Public | Dirty / files | Lines |
|---|---:|---:|---:|---:|---:|---:|---:|
| contract | 162 | 0 | 61 | 223 | 45 | 12 / 16 | 3,879 |
| sql | 61 | 0 | 26 | 87 | 23 | 9 / 18 | 4,098 |
| common | 1,144 | 49 | 735 | 1,928 | 380 | 100 / 137 | 81,400 |
| client | 577 | 0 | 266 | 843 | 87 | 39 / 44 | 23,371 |
| signatures | 16 | 0 | 15 | 31 | 0 | 9 / 22 | 2,597 |
| encryption | 84 | 0 | 40 | 124 | 24 | 16 / 30 | 5,476 |
| i18n | 112 | 0 | 106 | 218 | 18 | 27 / 35 | 7,527 |
| cache | 264 | 0 | 154 | 418 | 36 | 45 / 77 | 37,524 |
| auth | 208 | 0 | 126 | 334 | 3 | 27 / 46 | 8,774 |
| security | 771 | 3 | 793 | 1,567 | 79 | 150 / 226 | 85,683 |
| jobs | 1,381 | 204 | 789 | 2,374 | 504 | 164 / 242 | 168,911 |
| nest | 688 | 139 | 448 | 1,275 | 169 | 70 / 106 | 32,864 |
| ui (`lib` + `app`) | 615 (+1,262 generated) | 0 | 434 | 1,049 | 55 | 257 / 848 | 195,321 |
| **Total** | **6,083** (+1,262) | **395** | **3,993** | **10,471** | **1,423** | **922 / 1,847** | **657,425** |

The public 1,423 keywords sit in **780 exported declarations** (common 236,
jobs 206, nest 90, security 65, client 53, ui 42, contract 25, cache 23,
encryption 16, i18n 11, sql 10, auth 3, signatures 0). The largest carriers:

| Declaration | Keywords |
|---|---:|
| `BunJobs` | 43 |
| jobs' Mongo `CollectionLike` | 29 |
| `BunQueue` | 21 |
| jobs' schema builder `s` | 19 |
| `BunRouter` | 16 |
| common's `BunHttpAdapter` | 12 |
| `BunRunnerManager` | 12 |
| nest's `BunHttpAdapter` | 11 |
| `QueueSource` | 10 |
| `SqlDialect` | 10 |

### 2.3 `unknown`, by pattern

Counts are across all packages and include the generated files (the "public"
column is the public share). Each row gives the replacement, with a worked
example from the real code.

| Pattern | Count | Public | Replacement |
|---|---:|---:|---|
| Inside a cast's target (`as { code?: unknown }`, `as Record<string, unknown>`, the `unknown` of `as unknown as`) | 1,410 | 0 | Goes with its cast (§2.5) |
| `Record<string, unknown>` bag | 798 | 151 | A named interface for a known shape. `JsonObject` for JSON (documents, problem extensions, GraphQL extensions, policy diffs). A generic `TContext extends object` for a pass-through bag |
| Field (mostly in the generated maps) | 754 | 36 | The field's real type. In generated code, `JsonValue` |
| Array element (`unknown[]`, mostly generated) | 715 | 15 | The element type, or `JsonValue[]` for wire data |
| Reader-shaped parameter (`value: unknown` in a function returning a concrete type) | 692 | 94 | Name it a reader (`read*`, `parse*`, `decode*`, `validate*`, `check*`, `coerce*`), which the ratchet allows. Or make it a type predicate |
| Wire/JSON parameter | 332 | 42 | `JsonValue` when the value is parsed JSON. Otherwise a reader at the boundary and the concrete type after it |
| **Generic default** | 306 | **293** | §2.4 |
| Caught error passed on (`error: unknown` parameters) | 297 | 50 | Kept at the catch, the one allowed place, and narrowed there. A hook that receives it (`onError`) takes `Error` after `readError()` (Q3) |
| Function-type shape (`() => Promise<unknown>`, `(...args: never[]) => unknown`) | 252 | 120 | A generic result (`() => Promise<TResult>`), or `(...args: never[]) => void` for "any function" |
| Type argument (`ServerWebSocket<unknown>`, `Job<unknown, unknown>`, `Observable<unknown>`) | 242 | 75 | The generic carried through, or a structural handle (§2.4) |
| Sink parameter (`void` or no return type) | 237 | 17 | A generic `<T>(value: T)`. `this: unknown` (19) becomes `this: void` |
| Local variable (`const body: unknown = await response.json()`) | 215 | 0 | Pass it straight to a reader: `const body = readBody(await response.json())` |
| Return type / `Promise<unknown>` | 230 | 24 | A generic or concrete result |
| Type-level computation (conditional, mapped, `infer`) | 150 | 149 | Q2, "what stays" |
| Error field (`cause: unknown`, `error: unknown`) | 69 | 20 | `Error` (or `Error \| undefined`). `cause` is Q3 |
| Index-signature bag | 68 | 13 | As the `Record` bag |
| Generic constraint (`TArgs extends unknown[]`: 48) | 66 | 41 | Q1, "what stays" |
| Rest arguments (`...args: unknown[]`) | 57 | 8 | A generic tuple `<TArgs extends …>` (Q1) |
| Standard Schema (`StandardSchemaV1.Result<unknown>`, the vendored spec types) | 53 | 19 | The schema's `TOutput` generic. The spec's own interfaces are Q4 |
| Log fields (`fields: Record<string, unknown>`) | 32 | 6 | Q5 |
| Collection element (`WeakMap<object, unknown>`) | 26 | 11 | The value type, as a generic of the owner |
| Allowed: guard input / promise rejection / reader input | 226 / 195 / 37 | – | Stay |
| Allowed by the user's later ruling: untyped job `TData`/`TResult` defaults in jobs and nest | 102 | 102 | Stay. `TArgs` (24, runner handlers) is Q6 |

Worked examples, before and after:

- **Caught error passed on.** `packages/common/lib/sse/channel.ts:701`,
  `#error(error: unknown, what: string)`, logs it and calls `onError(error)`.
  The caller's `catch (thrown)` becomes `this.#error(readError(thrown), what)`,
  and the method takes `error: Error`. `readError` is a reader:
  `readError(value: unknown): Error` returns the value when it is an `Error`,
  and otherwise `new Error(String(value), { cause: value })`. That is a new
  public name if exported (Q3).
- **Record bag.** `packages/jobs/lib/shared/errors.ts:38`,
  `JobsError.context?: Record<string, unknown>`, "extra detail, safe to log".
  Becomes `context?: JsonObject`. The context is logged and serialised into
  the API's problems, so JSON is its contract.
- **Wire JSON.** `packages/auth/lib/captcha.ts:83`:
  `const code: unknown = ((await response.clone().json()) as { code?: unknown }).code`.
  Becomes `const code = readProblemCode(await response.clone().json())`, where
  `readProblemCode(body: unknown): string | undefined` narrows with `in` and
  `typeof`. One cast and two `unknown`s go, and the reader's input is the
  allowed one.
- **Reflection metadata.** `packages/nest/lib/gatewayWiring.ts:90`,
  `Reflect.getMetadata(GATEWAY_OPTIONS, wired) as { path?: unknown } | undefined`,
  becomes `readGatewayPath(Reflect.getMetadata(GATEWAY_OPTIONS, wired))`.
  `getMetadata` returns `any`, and passing `any` to an `unknown` parameter
  raises no `no-unsafe-*` finding.
- **Function shape.** `packages/common/lib/returnValues.ts:184`:
  `tableOrHandler as (...args: never[]) => unknown`. The "any function" top
  type without `unknown` is `(...args: never[]) => void`, because every
  function is assignable to it (a `void` result accepts any result). Where the
  result is used, a generic `TResult` carries it.
- **Type argument.** `packages/jobs/lib/queue/workerTarget.ts:387`,
  `JobProcessor<unknown, unknown>`, a processor loaded from a handler file. The
  file is outside the program, so its export goes through a reader
  (`readProcessorModule(module: unknown)`, which checks `typeof === "function"`)
  into the worker's own `TData`/`TResult` generics. The signature cannot be
  checked: Q7.
- **Generated code.** The client's code generator (`lib/codegen/print.ts:109`,
  `UNKNOWN`, and `schema.ts:282`, `{ type: "object" }` read as
  `Record<string, unknown>`) writes `unknown` for an untyped schema. The 1,262
  in the route maps are its output:
  - `path: unknown[]` 550 times, from security's problem schema (an `array`
    with no `items`);
  - `<field>: unknown` 556 times;
  - `200: unknown` for an undeclared response.

  An untyped JSON Schema describes a JSON document, so the generator writes
  `JsonValue` and `JsonObject` (declared in the generated file, which imports
  nothing). The source schemas gain `items`. Regenerating fixes the maps.

### 2.4 Generic defaults and "any instance" types (the public core)

The generic default is the single largest public pattern: 293 public `= unknown`
defaults on 175 declarations. Next come 72 public `any` type arguments, the
"any instance" (`BunQueue<any, any, any, any>`, `JobBuilder<any, any>`,
`BunJobs<any, any>`).

- **Untyped job data and result**: allowed (the user's ruling). That covers 102
  `TData`/`TResult`/`TAdHocResult`/`TQueueData`/`TQueueResult` defaults in
  jobs and nest, which stay as they are.
- **Removing a default does not remove `unknown`.** TypeScript gives an
  uninferred type parameter with no default `unknown` anyway (a
  `new BunQueue("x")` would read `BunQueue<unknown>`). It also breaks every
  bare annotation (`TS2314`). So defaults are replaced by a **concrete**
  default, never deleted:
  - WebSocket data (`TCustom`/`customWebsocketDataType`, 59 in common, nest and
    security). Bun's own `ServerWebSocket<T = undefined>` defaults to
    `undefined`. But `server.upgrade(req, { data })` on a bare router then
    accepts only `undefined`, which breaks code that passes data without naming
    the type. So the default is Q8.
  - `R`/`TResult` of handler and loader results in common, cache and client
    (`R = unknown`, about 20): a default of `void` where the result is ignored,
    otherwise the inferred generic with no default needed (they are inferred at
    every call).
  - Standard Schema `Input`/`Output` (20, contract and encryption): Q4.
- **"Any instance" → a structural handle or a generic visitor**, the two shapes
  the user already approved (`BunJobsModuleContext`, `RuntimeJobDefinition`).
  - A **handle** is an interface naming only the members the holder uses, with
    data-independent signatures. Every `BunQueue<TData, TResult>` fits it
    without a cast. Examples: `BunJobs.#workers` (`BunJobs.ts:1111`, the
    existing disable directive "any worker, whatever its job types") and nest's
    `queueToken.ts:11` (`BunQueue<any, any, any, any>`).
  - A **visitor** holds the instance behind
    `<R>(visit: <TData, TResult>(q: BunQueue<TData, TResult>) => R) => R`. It is
    used where the holder must call typed members. The existential type was
    proven in the Standard Schema probe (§2.6): a list of zod and valibot
    schemas held as `AnySchema[]` type-checks.
  - An **erasure to `JsonValue`** does not work for job data. An interface
    (`interface Welcome { to: string }`) is not assignable to
    `{ [key: string]: JsonValue }`, which is TypeScript's missing implicit index
    signature. So a handle or a visitor, never a `BunQueue<JsonValue>`.

### 2.5 Casts, by pattern

The source and target types come from the checker. The order of the rows is
the order of the tests, so each cast falls in the first that fits.

| Pattern | Count | Replacement |
|---|---:|---|
| Widening, or redundant (the source is already assignable) | 867 | Drop it (410 are `no-unnecessary-type-assertion` today), or annotate (`const x: T = …`), or `satisfies`. Most of the rest widen to a probe shape (`schema as { [DOCUMENTED]?: unknown }`, `contract/lib/schemas.ts:89`), which becomes `in` narrowing |
| Narrowing an `unknown` | 681 | A type predicate or a reader at the boundary |
| Downcast to a subtype | 357 | `instanceof`, a discriminant, or the subtype in the source's own signature. `common/lib/envelope/mac.ts:116`, `message as Uint8Array<ArrayBuffer>` for `crypto.subtle.sign`, becomes `message: Uint8Array<ArrayBuffer>` in the caller's signature, carried up |
| Union narrowing | 310 | `typeof`/discriminant checks, or a predicate (`common/lib/utils/route.ts:181`, `group as string`) |
| To a `Record` bag | 229 | `in` narrowing. TypeScript 4.9+ narrows `object` to `object & Record<"k", unknown>` with no keyword, then `typeof` |
| Narrowing an `any` (a library, `createRequire`, `JSON.parse`) | 226 | A reader (`security/lib/control/routes.ts:435`, `params as { id: string }`, becomes `readIdParam(params)`), or a typed wrapper of the library |
| Double cast `as unknown as T` | 206 (+206 inner halves) | Each is a missing generic or a structural view: `BunJobs.ts:1305`, `this.#definitions.all() as JobDefinitionOf<TJobs>[]`, is the very cast the user's `definitions()` decision removes |
| JSON/wire read | 111 | `JSON.parse(json) as T` (`jobs/lib/drivers/mongo/mongo-driver.ts:7400`) becomes a `JsonValue` reader. A `T` that is not JSON-shaped is decoded by the codec that wrote it |
| Ad-hoc probe shape (`as { x?: unknown }`) | 109 | `in` narrowing: `auth/lib/limiter.ts:42` |
| Object/array literal (`{} as RunnerStats`, `[] as Range[]`) | 106 | An annotation (`const ranges: Range[] = []`), or the whole literal (`jobs/lib/runner/RunnerController.ts:680` builds `RunnerStats` field by field; a literal of its `STAT_FIELDS` does the same) |
| To a type parameter (`value as T`, `undefined as TResult`) | 89 | The generic's real source: a codec or schema parameter that produces `T`, or `TResult \| undefined` in the signature |
| Literal/`keyof` narrowing | 86 | A predicate over the const list (`isOneOf(LIST, value): value is (typeof LIST)[number]`, which really checks `includes`) |
| `as never` | 72 | Mostly a call to an overload or generic that did not infer: generics, or a narrower overload |
| To `unknown` alone | 68 | Mostly feeding an `unknown` parameter: goes with that parameter |
| `Object.keys`/`entries` typed | 51 | Iterate a const key list (`blob-frame.ts:145`, `Object.keys(TYPES) as ObjectKind[]`, becomes `OBJECT_KINDS.find(…)` with `TYPES satisfies Record<ObjectKind, string>`) |
| Function type / generic instance | 46 + 46 | Generics |
| Dynamic import/require | 43 | Q7 |
| Reflection metadata (Nest) | 37 | Typed metadata readers (the user's decision) |
| Unrelated types (overlap) | 24 | Each is a design bug: find the missing generic |
| DOM (`event.target as Element`) | 12 | `instanceof Element`, which costs nothing and is honest in a browser |
| Error narrowing | 9 | `instanceof` |
| `as any` | 2 | `common/lib/utils/native.ts:875`: typed iteratees |

Two rules for the replacements, which review enforces:

- **A guard must check.** A predicate that returns `true` without looking, or
  that checks less than its type claims, is a cast in disguise.
  `Object.keys(o).filter((k): k is keyof T => true)` is one. So is
  `isKey(o, k): k is keyof T` over a generic `T`: an object may carry keys its
  type does not name, so `Object.hasOwn` does not prove `keyof T`. Iterate a
  key list the type is built from.
- **On a request's hot path, prefer a type-only fix** (a generic, an
  annotation, `satisfies`) over a new run-time check. A check added to
  `BunRequest`/`BunResponse`/`BunRouter` code is a speed change, which the
  router rule says stays the same or improves. Measuring that needs the user's
  yes (§5).

### 2.6 What was proven by experiment

The Standard Schema probe is `_scratch/.../ss-probe/probe.ts`, compiled with
TypeScript 6.0.3 against the repo's own zod 4, valibot 1 and arktype 2. It
declares a strict Standard Schema interface: no `unknown` anywhere,
`validate(value: JsonValue)`, no defaults. Then:

- `accept<I, O>(s: StrictSchema<I, O>): O` infers `{ n: number }` from each
  library's object schema;
- an existential `AnySchema[]` of mixed libraries type-checks;
- the compile is clean.

So a consumer of schemas can be fully generic. The other direction, schemas
bunnery *produces*, is Q4. The Nest probe (`ss-probe/nest.ts`) shows Q1's limit
(§6).

## 3. The lint ratchet

### 3.1 What `bun lint` (1.5.0+9749a871a) supports: measured

The probes and their results are in `_scratch/bunnery/strict-types/lint-probe/`
(`probe.ts` to `probe4.ts`, `run.sh`, `selector2.txt`).

| Rule / question | Result |
|---|---|
| `@typescript-eslint/no-explicit-any = "error"` | Supported. Reports an `any` annotation, `any[]` and `as any` (the last also under the assertion rule) |
| `@typescript-eslint/consistent-type-assertions` with `assertionStyle = "never"` | Supported (Bun's docs list `"never"`, and the probe confirms it). Reports `x as T`, `<T>x`, `{…} as T`, `[…] as T`, `as any` and `as unknown as T`. **`as const` and `as const satisfies T` pass.** `x!` passes |
| `no-restricted-syntax` with `TSUnknownKeyword` | Supported, with typescript-eslint node types |
| esquery in it | `:not()` and `:matches()` over complex selectors with `>`, `:function`, attribute paths (`[returnType.typeAnnotation.type='TSTypePredicate']`), regex attributes (`[id.name=/^read/]`) and field selectors (`TSUnknownKeyword.default`) all work |
| Override order | A later `[[lint.overrides]]` wins over an earlier one for the same file, as in ESLint |
| Disable directives | `// eslint-disable-next-line <rule> -- reason` silences a finding. **`--no-inline-config` ignores every directive**, so a run can count the hidden ones |
| CLI `--rule` | Wins over file overrides, takes a JSON value (the long selector passes intact), and runs with `--format=json` |
| `-c <file>` | Does **not** take a TOML config: it reports "File ignored because no matching configuration was supplied" for every file. So the ratchet passes its rules with `--rule`, not a second config |
| Cost | The three rules over the 1,853 shipped files: 18.5 s wall, typeAware config included |

The `unknown` selector, checked on 49 probe cases (`selector2.txt`, with the
job-default clause of `probe4.ts`). It reports every `TSUnknownKeyword` except
where it is:

1. a parameter of a function, method, function type or declared function whose
   return type is a type predicate (`v is T`, `asserts v is T`);
2. a `catch (e: unknown)` annotation;
3. a parameter of a callback passed straight to `.catch(…)` or `.then(…)` (a
   rejection reason, which `Promise` types as `any`);
4. a parameter of a **reader**: a function, arrow, method, property or
   signature named `read`, `parse`, `decode`, `validate`, `check` or `coerce`
   (alone or followed by a capital), with a return type that is not `void`,
   `boolean`, `undefined`, `never`, `any` or `unknown`. A `Promise<T>` return
   is allowed. A reader that returns `void` must become `asserts v is T`, and a
   boolean `isX` must become `v is X` (80 functions named `is*` take `unknown`
   and return `boolean` today);
5. in **@bunnery/jobs and @bunnery/nest only** (their override), the default of
   a type parameter named `TData` or `TResult` (and the queue-level names
   listed in Q6): `TSTypeParameter[name.name=/^(TData|TResult)$/] > TSUnknownKeyword.default`.
   A constraint (`TData extends unknown`) is still reported.

It reports a parameter of a guard that is not the one narrowed (`p25`'s second
parameter) as allowed. esquery cannot compare the predicate's name with the
parameter's, so review catches that.

### 3.2 Where it lives

- **The rules** go in the root `bunfig.toml`, in one
  `[[lint.overrides]]` for `files = ["packages/*/lib/**", "packages/ui/app/**"]`:
  - the three rules at `"error"`;
  - `@typescript-eslint/ban-ts-comment` with `ts-expect-error = true` (none
    exist today);
  - (Q9) the five `no-unsafe-*` rules raised from warnings to errors.

  A second override for `packages/{jobs,nest}/lib/**` repeats
  `no-restricted-syntax` with clause 5 added. Clean files get the errors in the
  editor and in every `bun run lint` at once.
- **The known list** is `scripts/strict-types/known.json`, one line per file,
  sorted:

  ```json
  { "packages/common/lib/BunRouter.ts": { "any": 3, "assertion": 120, "unknown": 40 } }
  ```

  It is written by `bun scripts/strict-types.ts --write`. That command also
  rewrites a generated `[[lint.overrides]]` block in `bunfig.toml`, between
  `# BEGIN strict-types known (generated: bun scripts/strict-types.ts --write)`
  and `# END`, which turns the three rules off for the listed files. One line
  per file in both, so two parts that each remove lines merge without a
  conflict.
- **The exceptions** (what stays, §6, once the user decides) are
  `scripts/strict-types/exceptions.json`. Each entry is a file, a rule, a count
  and a reason, and the matching lines carry a disable directive with the same
  reason. Exceptions do not shrink. They are reviewed.
- **`--write` only lowers.** It refuses to add a file or raise a count. A new
  finding in a listed file is fixed, never recorded.

### 3.3 How shrink-only is enforced

`scripts/__tests__/strictTypes.test.ts`, in `bun run test:scripts` and so in
the gate's light checks, runs the counter once (`bun lint --no-script
--format=json --no-inline-config`, with the three rules forced on through
`--rule`, values read from `bunfig.toml` so there is one definition) and
asserts:

1. **The bunfig block matches `known.json`.** It is the generated text, byte
   for byte.
2. **A listed file has exactly its recorded counts.** Fewer fails, naming the
   file: "lower it to N, or delete its line when clean", the
   `KNOWN_HARDCODED` rule. More fails, naming the new findings.
3. **An unlisted shipped file has no finding.** Lint already fails it. The test
   holds it too, so the ratchet does not depend on the editor's config.
4. **No growth against `origin/develop`.** Its `known.json` comes from
   `git show origin/develop:scripts/strict-types/known.json`. No new file and
   no higher count are allowed, so a PR cannot re-list a file. It skips visibly
   when the ref is missing.
5. **Every disable directive naming one of the rules in shipped code is an
   entry of `exceptions.json`.** It compares the counts with and without
   `--no-inline-config`.
6. **Every listed file exists.**

The negative controls, in the same test:

- a fixture directory, `scripts/__tests__/fixtures/strict-types/`, with each
  allowed form and each reported form, and its exact expected counts;
- a temporary copy of a clean shipped file with one planted `as`, one `any` and
  one `unknown` field, which must fail case 3;
- a copy of a listed file with one finding removed, which must fail case 2
  ("lower it");
- a copy of `known.json` with an added line, which must fail case 4;
- a planted `// eslint-disable-next-line` without an exception, which must fail
  case 5.

The first `--write` records today's 922 files (about 11,556 findings once the
untyped-job clause allows its 102). Each part ends with its package's lines gone.

### 3.4 Public types in the consumer check

`scripts/consumer-check.ts` already fails an export whose type is `any` (its
`IsAny` probe on every named value and type export). That sees the export,
not its members. Two additions:

- **A declaration scan**, beside the leak scanner. It reads the packed `dts/`
  reachable from each entry with `ts.createSourceFile` and applies the same
  allowed positions (shared from `scripts/strict-types.ts`). It reports a new
  cell status, `LOOSE`, for any `any` and any `unknown` outside them. Because
  it reads emitted declarations, it catches **inferred** `any`/`unknown`,
  which no source lint can see: `sessionFactors()` today. The fix there is a
  return annotation naming better-auth's plugin type, after which the `any`
  stays inside better-auth's declarations, where it belongs.
- **Probes per changed type**, in each `consumer-check.json` `probe` snippet
  (`Expect`/`IsAny`/`Equal` are in scope). Each pins the new shape a user
  relies on. Examples:
  - `Expect<Equal<Parameters<BunJobs<AppJobs>["queue"]>…>>`;
  - "a bare `BunQueue` accepts interface-typed data", the regression §2.4
    warns of;
  - `JobsError["context"]` is `JsonObject | undefined`.

Every part runs its package's consumer check with the scan at zero, except for
its exceptions.

### 3.5 Other config facts

- `no-restricted-syntax` is `"off"` at the root today, so the shipped-code
  override is its only use. More selectors can join its array.
- **The copied files** (the thirteen `scripts/build-declarations.ts` and
  `tsconfig.build.json`) are outside the shipped globs. The 4.4.x scripts pass
  changes all thirteen together.
- **Never `bun lint --fix` broadly** for this work. Its fixes include
  `no-duplicate-type-constituents`, which must never be autofixed. The 410
  redundant casts are removed with
  `--no-config-lookup --rule '@typescript-eslint/no-unnecessary-type-assertion: error' --type-aware --fix`,
  and the diff checked to touch assertions only. The first part to do it
  verifies that recipe on a copy.

## 4. Public type changes (the changelog)

Every changed public type gets its JSDoc. It gets its README text, `site/` pages
and skill reference in the same PR (`bun scripts/docsSync.ts`, "The four stay
in step"), and a `CHANGELOG.md` entry under 4.4.0, "Types". How a user adapts:

| Package | Exported types and options that change | How user code adapts | Can break a build? |
|---|---|---|---|
| contract | Standard Schema copies (Q4); `ContractLogger`/`ContractLogEvent` fields (Q5); `ConfigError.details`; `createReceiver`, `getContract`, `forwardContract` results; `WireLeaf`, `ChannelMessage`, `OutputAt` | Results get narrower: reads need no narrowing they lacked | Only where code passed an `unknown` it never checked into a now-typed input |
| sql | `SqlDialect`: `isUniqueViolation(error: unknown): boolean` and the like become predicates (`error is …`); `value: unknown` becomes the dialect's value type; `MongoClientLike`, `MongoIndexCollection` structural views | A custom dialect still type-checks: a wider parameter is assignable, and a predicate is assignable to `boolean` | No for callers. A custom `SqlDialect` that returns an `unknown` now has to return the value type |
| common | `LogFields` (Q5); `ConsoleLike`'s `(...args: any[])` becomes the shape `createLogger` calls, so any real console still fits; `BunRouter`/`BunHttpAdapter`/`BunResponse` WebSocket-data default (Q8); `res.locals` and the response bags; the `native.ts` helpers (`get`, `merge`, `flattenDeep`, `JsonifyValue`) typed by their generics; `Route.callbacks: any[]` (Q10); the generated verb overloads (`TCustom = unknown`, whose generator `scripts/generate-verb-overloads.ts` changes) | Most are narrower results or generic inputs | **Yes**, where an `any` result becomes concrete. Code that used `any` freely (a helper's result passed anywhere) now meets real types. Q8 decides the WebSocket case |
| client | `HttpError.body` and `HttpErrorBody` become `JsonValue \| string` (what the client parsed); `GraphQLResponseError` extensions become `JsonObject`; `VariablesOf`, `BodyOfSpec`, `WireBody`, `CustomBody`, `HeadersAt`; the IndexedDB persister's views become a generic value; **generated route maps** write `JsonValue` for untyped schemas | Regenerate: `bun-client generate`. Reads of an untyped field become `JsonValue` | A user's committed generated file keeps compiling. A regenerated one narrows, so code assigning an untyped field to a concrete type without a check fails |
| encryption | Its Standard Schema copy (Q4); `Encrypted<T>`, `encrypted(schema)`, `Decryptor`; channel socket message types | Generic inputs | Unlikely |
| i18n | `I18nStore`, `RichValues`, `TextFunction`, `ArgOf`/`Balanced` (type-level, Q2) | None for message users | Unlikely |
| cache | `Cache<Schema>`, `CacheSchema`, `CacheLoader` results, `Codec.decode`/`encode` (a reader by name), `CacheEventMap.error` becomes `Error`, `CacheEntry`, the Keyv store views, `MongoClientLike`, `BunCacheWorkerEnv` bindings | Loaders and codecs are inferred. Event listeners typed `(e: unknown)` still fit | Where a cache was used untyped and read as `any` |
| auth | `AuthInstance`, `AuthorizeAuth`, `createAuthClient`'s result; `sessionFactors()` gets an explicit return type | None | No |
| security | `StoreCodec`, `SharedStateStore`, `PolicyChange`/`PolicyChangeDto`/`diffPolicies` become `JsonValue` (policies are JSON); its three `JsonObject` aliases, which today hold `unknown`; `RequestSample`, `AuditIntentInput.details`, `ChallengeDescriptor`, `JobsQueueLike` | Narrower reads | A custom `StoreCodec` must return its value type |
| jobs | On `fix/jobs-api-typed-bunjobs`: `definitions()` (`RuntimeJobDefinition`), `defineByName`, `JobsApiContext.queue<TData, TResult>`. Then: `BunJobs`/`BunQueue`/`JobBuilder`/`JobDraft` "any instance" arguments become handles or the generic; `add(name, data?: unknown)` on an untyped queue keeps its untyped-job `unknown` (allowed); `BunRunnerManager`, `RunnerHandler`, `defineHandler` (`TArgs`, Q6); `QueueSource`/`RunnerSource`/`ResolvedRunner`; the schema builder `s` (`Schema<any, any>` becomes the visitor or `Schema<TIn, TOut>`); the Mongo `CollectionLike` (29) structural view; `QueueDriver` and the drivers' public option bags; `JobsApiConfig`; `IsolatedJob` | Typed contexts gain precision. Untyped use is unchanged | **Yes, the most likely**: `jobs.queue(name)` on an untyped context returns `BunQueue<any, …>` today, and users' `.add` calls with values of any type compile. After it, they meet the queue's real types. Every Mongo `Collection` must still fit `CollectionLike`, checked against the real `mongodb` types in the consumer check |
| nest | `BunJobsModule` options (`BunJobsModuleContext`), `QueueTokenClass`, `WorkerRef`, `RegisterRemoteWorkerAsyncOptions`; the interceptors become generic in `TIn`/`TOut`; `ReplyAdapter`; the WebSocket message types (`MessageEventType`, `WsAckFunction`, `WsResponseTransform`); `MulterModuleAsyncOptions` (Q1) | DI is unaffected: Nest constructs the classes with no type arguments | Where a `BunQueue<any>` injected by token was used untyped |
| ui | `UiLocaleOptionsInput`, `MountEncryptedSocket`, `MountElement`, `DocsUiDocumentThunk`/`SpecDocument` (OpenAPI/AsyncAPI documents become `JsonObject`), `ApiError`/`ProblemDto`, `resolveLayout`/`resolveThemeInput` inputs (readers) | Narrower reads | Unlikely |

**New public names this needs.** Each is asked before it is built:

- `JsonValue`, `JsonObject` and `JsonPrimitive` in @bunnery/contract. They are
  moved from common's `native.ts`, which re-exports them, so its names are
  kept. contract has no dependency, and every package needs them.
- `readError` (Q3).
- The structural handles in @bunnery/jobs (names to propose in P11a, e.g. a
  queue handle and a worker handle).
- The generated route maps' local `JsonValue`/`JsonObject`, which are not
  exported.

## 5. The split into parts

One PR per part, ordered by dependency. Each part begins with the mechanical
pass, which is the 410 redundant casts and `this: void`. Each ends with its
package's `known.json` lines deleted, its consumer-check scan at zero, and:

- its README, site, skill and changelog in step;
- `bun scripts/typecheck.ts`, which covers the examples and `examples/docs`,
  since public types reach their code;
- lint and format in the package;
- the focused tests on both Buns (1.5.0, and the users' 1.4.2 under a memory
  limit).

The coordinator runs the full suites once on the combined tree. The estimates
are agent-hours of building, not gate time.

| Part | Base | Size (findings / public / files) | Risk | Checks beyond the common ones | Estimate |
|---|---|---|---|---|---|
| **P0 ratchet** | develop | tooling: `scripts/strict-types.ts`, `known.json`, `exceptions.json`, the bunfig blocks, `strictTypes.test.ts` with its controls, the consumer-check scan and `LOOSE` status | low | `bun run test:scripts`, `lint:scripts`; consumer-check's own tests (`scripts/__tests__/consumer-check.test.ts`) | 6 h |
| **P1 contract** | P0 | 223 / 45 / 12 | medium: every package imports it; holds the JSON types and Q4 | contract suite; browser safety and `treeShaking.test.ts` (it is browser-safe, so a new reader adds bytes); consumer-check contract and common (re-export) | 4 h |
| **P2 sql** | P0 | 87 / 23 / 9 | low | sql suite; targeted SQL suites of jobs and cache with the database URLs (they implement `SqlDialect`); consumer-check sql | 2 h |
| **P3a common: helpers** | P1 | `utils/native.ts`, `logging.ts`, `errors.ts`, `types/` (425 findings) | medium (Q5) | common suite; nest and jobs checks (dependents); consumer-check common | 8 h |
| **P3b common: HTTP core** | P3a | `BunRequest`, `BunResponse`, `BunRouter`, both adapters, WebSocket, multipart, validation, the generated overloads (790) | **high**: hot path and the widest public generics (Q8) | `generate-verb-overloads.ts --check`; `*.type-test.ts` via `bun run check`; Nest matrix 11.2.7, 12.2.0 and 11.2.12 plus the lock; `aot-explain.ts common`; any new run-time check on the request path needs the user's yes for a router-guard A/B | 12 h |
| **P3c common: the rest** | P3b | docs/openapi/asyncapi, sse, webrtc, channel, envelope, mtls, views (713) | medium | as P3a; `examples/common` run-all on memory | 8 h |
| **P4 client** | P3a | 843 / 87 / 39, plus the code generator | medium-high: generated output changes | client suite; `bun run check:client` in ui, auth and the playground after regenerating; bundle-size tests (browser-safe) | 10 h |
| **P5 signatures** | P1 | 31 / 0 / 9 | low | signatures suite (RFC vectors); aot-explain `./client`, `./server` | 1 h |
| **P6 encryption** | P4 | 124 / 24 / 16 | medium: its Standard Schema copy, the 7.5 kB bound, and `lib/format.ts` (no run-time change allowed: the wire format is versioned) | `leaks.test.ts`; the 7.5 kB `createEncryptor` bound; aot-explain `./client`, `./server`, `./http`; replay stores on cache's servers | 3 h |
| **P7 i18n** | P3a | 218 / 18 / 27 | low-medium (type-level parser, Q2) | i18n suite; `entries.ts`-driven packaging and browser-safety tests | 4 h |
| **P8 cache** | P2, P3a | 418 / 36 / 45 | medium: drivers | cache suite with `BUN_CACHE_TEST_*` URLs (Redis, SQL, MongoDB and its replica set, S3, Azure); conformance kit; aot-explain `./http`, `./throttle` | 8 h |
| **P9 auth** | P8 (it peers on cache, client, jobs and security; types only) | 334 / 3 / 27 | low-medium | auth suite and `test:seeded`; better-auth matrix 1.7.8; consumer-check auth (`consumerLib: DOM`) | 6 h |
| **P10a security: request path** | P8, P5 | engine, http, serve, stores, rules, policy, agent (545) | medium-high: request entries | security suite; store conformance kit; aot-explain `./serve`, `./http` | 10 h |
| **P10b security: control plane** | P10a | control, analytics, challenge, partners (1,022) | medium | as P10a; `examples/ui/security` (its `permissions.ts` parses the guide) | 12 h |
| **P11a jobs: queue, context, runner** | `fix/jobs-api-typed-bunjobs` merged, P2, P3a | `BunJobs`, `BunQueue`, `JobBuilder`/`JobDraft`, runner, summon, provider, remote (1,397; the handles) | **high**: the widest public change | jobs suite (coordinator, with the database URLs, exclusive); `test:seeded`; the compute-provider template gate (provider API); consumer-check jobs with the probes in §3.4 | 16 h |
| **P11b jobs: drivers** | P11a | Mongo `CollectionLike`, Redis, SQL, file (389); plus @bunnery/sql's `SqlDialect.jsonOut`, which P2 left typed `<T>(value: unknown, fallback: T) => T` (its `unknown` in `lib/dialect/types.ts` and 5 casts in `lib/dialect/dialect.ts`, held in `known.json`): P11b switches it to `JsonValue \| TFallback` and writes the jobs readers its 10 call sites in `lib/drivers/sql/sql-driver.ts` then need (job options, failures, stacktraces, events, flows, runner records). A checking reader there walks every document a job read decodes, so its hot-path cost needs the user's yes for a measurement before it lands | medium-high: real servers | as P11a; the 8-backend examples sweep once | 8 h |
| **P11c jobs: management API** | P11b | api routes, schema builder `s`, ws events, the internal `BunQueue<any, any, any>` reads through `withQueue` (587) | medium | as P11a; nest's suite and its 11.2.7 column (`BunJobsApiModule`); ui's jobs tests; `gen:client` regenerated | 10 h |
| **P12a nest: HTTP and WebSocket** | P3b | adapters, interceptors, validation, upload, throttler and the request-path entries (778, with the module files outside `jobs/`) | medium | nest suite; Nest matrix columns; consumer-check nest; `examples/nest`; aot-explain `./auth`, `./cache`, `./encryption`, `./security` | 8 h |
| **P12b nest: modules** | P11c, P12a | jobs module, explorer, decorators, its metadata casts (readers) (443) | medium | as P12a; ui's `nest.nest.test.ts` | 8 h |
| **P13a ui: lib and generated maps** | P4, P11c, P10b | `lib/` (249 findings) and the regenerated route maps (1,262) | low | `check:client`, `check:messages`, `budget.test.ts`, `entryIsolation.test.ts` | 4 h |
| **P13b ui: app** | P13a | `app/` (800 non-generated findings) | medium: bundle budgets, DOM | ui suite (heavy) and `test:seeded`, three seeds; e2e in Chrome; `budget.test.ts` | 12 h |

The total is about 160 agent-hours: 21 PRs. Sizes are the analyzer's findings per path, without the allowed ones. common, security, jobs, nest and
ui are split by area, each sub-part one PR, stacked.

**Agents at once: four.**

- **The dependency graph does not allow more for long.** Wave 0 has three
  independent parts, and only wave 1 has five.
- **The machine is shared.** The five worker-runtime agents use it too, with
  two heavy slots. Each agent runs its focused tests on both Buns, and the
  coordinator runs every full gate (the one-full-run rule).
- **Every part edits `known.json` and its bunfig block.** One line per file
  keeps that mergeable, but more stacks mean more rebases over each other's
  removals.

| Wave | Parts | Agents |
|---|---|---|
| 0 | P0 (A), P1 (B), P2 (C) | 3 |
| 1 | P3a → P3b → P3c (A, in turn); P4 (B); P5 → P6 (C); P7 (D) | 4 |
| 2 | P8 → P9 (B); P10a → P10b (C); P11a → P11c (D, once the jobs fix merges); A finishes P3 | 4 |
| 3 | P12a → P12b (A); P13a → P13b (B) | 2 |

**Each brief** carries:

- these rules;
- the no-attribution rule;
- no plan citations in shipped text;
- the JIT/AOT rule (§2.5);
- "fix in-scope bugs, ask for new public names";
- the change-report rule: every reworded message, old and new. A cast replaced
  by a reader can change a refusal's text.

## 6. What stays: for the user

**The user's decisions (2026-12-27)** on the questions below:

- **Q1 and Q2: allowed.** `unknown` stays in rest-tuple constraints and in type-level computation (conditional and mapped types, `infer`), never as a value's type.
- **Q3: approved.** A new public `readError(value): Error` in @bunnery/contract; error hooks take `Error`, and a thrown non-Error arrives wrapped, the original as `cause`. A behaviour change, in the changelog.
- **Q4: keep the spec's types.** The vendored Standard Schema copies stay as the spec writes them; bunnery's own APIs around them are generic.
- **Q5: generic per call** for sinks (log fields, `cause`, debug output).
- **Q6: yes.** The untyped-job exception covers runner handlers' `TArgs = unknown` and the queue-level aliases on the job defaults.
- **Q7: one checking reader per run-time-loaded module.**
- **Q8: `object | undefined`** is the WebSocket upgrade data default.
- **Q9: yes.** The five `no-unsafe-*` rules are errors in shipped code, under the ratchet.
- **Q10: yes.** No `any` disable directive is left: the router-compat ones are rewritten, the BunJobs one becomes a structural handle.
- **Q11: literals** over a cast helper.
- **New names:** `JsonValue`, `JsonObject` and `JsonPrimitive` move to @bunnery/contract (@bunnery/common re-exports them). `readError` is approved. The jobs handles' names are proposed to the user in P11a, before they are built.
- **Running it:** start now, four agents at once, in the waves of §5; the jobs and nest parts wait for `fix/jobs-api-typed-bunjobs` to merge.

These are the places where I believe `unknown` or a cast is needed beyond the
two allowed forms, with my reasoning. Each needs the user's decision.

1. **Q1. Rest-tuple constraints** (`TArgs extends readonly unknown[]`: 48, 41
   public). A rest parameter needs an array-typed type parameter. No top tuple
   type exists without `any`/`unknown`: `never[]` refuses `[string]`. The Nest
   probe shows the trap. `useFactory: (...args: never[]) => T` does not flow
   into Nest's `FactoryProvider.useFactory: (...args: any[]) => T` (TS2322,
   "`any` is not assignable to `never`"). A generic
   `TArgs extends readonly object[]` does flow, but refuses a factory taking a
   string token's value. **Recommend allowing `unknown` in a type parameter's
   constraint when the parameter types a rest tuple.** That is the type of
   no value, only of "some tuple".
2. **Q2. Type-level computation** (150, 149 public): `unknown` as the identity
   of `&` in a conditional branch, the `[T] extends [unknown]` and `IsAny`
   detectors, and `infer` positions. Many can be rewritten:
   - distribution is `T extends T ? …`;
   - an identity over object types is the other operand.

   Some cannot without changing meaning (`& {}` drops `null`/`undefined`).
   **Recommend allowing it inside conditional and mapped types**, where it is
   never the type of a value, field, option or result. The alternative is a
   rewrite of each, which I estimate adds 6 h across common, client, i18n and
   contract.
3. **Q3. Caught errors after the catch.** At the catch (allowed) they are
   narrowed by `readError(value: unknown): Error`. That wraps a thrown
   non-`Error` as `new Error(String(value), { cause: value })`, so hooks
   (`onError`) receive `Error`. That is a run-time change for code that
   throws strings, and `Error.cause`'s own type is `unknown` in
   `lib.es2022`. **Recommend `readError` as a public name in contract, with
   hooks taking `Error`.** The alternative is to keep `error: unknown` on
   hooks as a reader input.
4. **Q4. The Standard Schema spec types**, vendored three times
   (`common/lib/types/standardSchema.ts`, `contract/lib/standardSchema.ts`,
   `encryption/lib/standardSchema.ts`). Schemas bunnery **produces**
   (`toStandardSchema`, jobs' `s`) must declare the spec's
   `validate(value: unknown)`. Under `strictFunctionTypes`, a narrower input
   would make them unassignable to other libraries' `StandardSchemaV1`. The
   converters' `Record<string, unknown>` returns must stay too, or zod's and
   others' converters stop fitting. **Recommend**:
   - keep the spec interfaces verbatim as an exception (the spec's own
     guard input), listed in `exceptions.json`;
   - remove `unknown` from everything bunnery writes around them, using the
     probe's generic shape;
   - decide the `Input = unknown, Output = Input` defaults. Keeping them
     matches the spec, and users write a bare `StandardSchemaV1` as its docs
     do. Removing them breaks bare uses (TS2314).
5. **Q5. Sinks that accept any value**: log fields (`LogFields`, 32), `cause`,
   the `describe(value)` helpers that format a value for a message, and the
   `jsonClone`/`serializeError` inputs. The honest type of "anything the sink
   can write" includes `object`, which with the primitives is as wide as
   `unknown`. Narrowing log fields to JSON would break `logger.info("x", { error })`
   and every logged class instance. Options:
   - a generic per call, `info<TFields extends object>(…)`;
   - a named `LogValue` union, honest but nearly `unknown`;
   - allowing `unknown` as a sink's input, like a reader's.

   **Recommend the generic per call.**
6. **Q6. Runner handlers' `TArgs = unknown`** (24 in jobs and nest), and the
   queue-level names (`TAdHocResult`, `TQueueData`, `TQueueResult`). Does
   "an untyped job's data and result" cover an untyped runner handler's
   arguments and these aliases? **Recommend yes**, adding them to clause 5.
7. **Q7. Values whose types the program cannot see**:
   - modules loaded at run time by name: optional peers through
     `createRequire` (43 casts, e.g. `auth/lib/limiter.ts:42`), and handler
     files a worker imports (`workerTarget.ts`);
   - functions handed in from JavaScript.

   A reader can check `typeof === "function"` but not a signature, so
   `readProcessorModule` returns a typed processor on trust of the module's
   identity, without saying `as`. **Recommend a reader per loaded module that
   checks every member it uses, with a JSDoc saying what it cannot check.**
   That is honest, cast-free and keyword-free beyond the reader's input. The
   alternative is an explicit exception per load site.
8. **Q8. The WebSocket data default** (`TCustom = unknown`, 59 in common, nest
   and security). `undefined` (Bun's default) breaks bare routers that pass
   `upgrade(req, { data })`. `object | undefined` accepts every object and
   refuses primitives. No default is not an option (§2.4). **Recommend
   `object | undefined`**, with a consumer-check probe of a bare router
   upgrading with object data.
9. **Q9. Implicit `any`** (174 `no-unsafe-*` warnings in shipped code today:
   `JSON.parse`, `Response.json()`, better-auth and Nest values). They are
   `any` without the keyword, which the three rules cannot see. **Recommend
   raising the five rules to errors in the shipped-code override**, under the
   same ratchet (a fourth count in `known.json`).
10. **Q10. The five existing deliberate `any`s** (disable directives with reasons):
    - `common/lib/utils/route.ts:22`, `:83` (`Route`'s fields kept as
      `@routejs/router` typed them, "so code written against it still
      compiles") and `BunRouter.ts:789` (callbacks are any functions). They
      can become `(...args: never[]) => void` callbacks, which code reading
      them as `any` would feel. **Recommend changing them in 4.4.0** (it is a
      minor, but `Route` is a deep type few name).
    - `nest/lib/MulterModule.ts:69`, Nest's factory contract: Q1 covers it.
    - The fifth directive, `jobs/lib/BunJobs.ts:1111`, is replaced by a handle
      (§2.4).
11. **Q11. Building a total `Record<K, V>` from a key list.** TypeScript cannot
    prove a loop fills every key (`{} as RunnerStats`, 106 literal casts).
    **Recommend literals** where the keys are fixed, which covers all of them
    measured so far, over one shared helper with a reviewed cast.

Answering Q1, Q2 and Q6 changes the selector (clauses for constraints,
conditional types and the extra names). Q4, Q7 and Q10 add `exceptions.json`
entries. Q3, Q5 and Q8 change public types (§4).

## 7. Reproduce

```bash
cd ../_scratch/bunnery/strict-types          # node_modules links to the plan's worktree
bun inventory.ts <repo>                       # areas x kinds
bun analyze.ts <repo> --examples 3 --json results/findings.json > results/analysis.txt
bun dts-scan.ts <repo>                        # after `bun run build:types` in each package
lint-probe/run.sh lint-probe/probe3.ts        # one probe's findings per case
```
