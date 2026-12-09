# Keeping your app on AOT's fast path

`bun build --compile --aot` compiles your app ahead of time. The JIT learns
each object's shape by watching the program run. The ahead-of-time compiler
cannot watch, so it has to prove the shape when it builds. Where it can prove
it, a property read is one load at a fixed offset. Where it cannot, the read
becomes a lookup at run time.

This guide covers the patterns in **your own code** (handlers, middleware,
options, the data you read from requests) that decide which of the two you
get. For each one it gives the pattern to avoid, the one to use, and what
both measured under the JIT (`bun app.ts`) and compiled
(`bun build --compile --aot`). Only patterns that are at least as fast under
the JIT are recommended. Where a change helps only the compiled build, the
entry says so and gives what it costs the JIT.

## How the figures were measured

- **Bun and machine.** Bun 1.4.6-canary.1+b05d24ecf, on an Intel i9-11900H
  under Linux x64.
- **Runs.** Each figure is the median of 5 interleaved runs, each a fresh
  process pinned to one core. Within a run, the figure is the median of five
  300 ms windows after an 800 ms warm-up.
- **Units.** Figures are operations per second: **JIT / compiled**.
- **The benchmarks** are in
  [`benchmarks/aot-patterns/`](../benchmarks/aot-patterns/): one directory per
  pattern, one file per variant. `bun benchmarks/aot-patterns/run.ts` runs
  them on your machine.

The figures are small programs that do one thing in a loop. They show the
direction and the size of an effect, not what your app will gain: a handler
also parses, validates, waits on a database and writes a response. Measure
your own app as well (see [Measuring your own app](#measuring-your-own-app)).

## What still costs, whatever you write

Compiled code is not yet as fast as warm JIT code on the same fixed shape. In
these benchmarks, a pattern at full speed in both modes ran at 0.47× to 0.9×
of its JIT throughput when compiled. For example, a field read through
declared class fields ran at 281 M/s under the JIT and 131 M/s compiled. This
is a property of the compiler, tracked in
[oven-sh/bun#50336](https://github.com/oven-sh/bun/issues/50336), and no
pattern in this guide closes it. What compiling gains is start-up, memory and a
build with no JIT warm-up; what the patterns below do is keep the compiled
code from falling further behind.

## Measuring your own app

```bash
bun check --aot --explain ./server.ts          # the report, without building
bun check --aot --explain=json ./server.ts     # every entry, one JSON object per line
bun build --compile --aot ./server.ts --outfile server
```

The text report lists up to 20 entries, worst first. Each starts with `warn:`
(fix it) or `note:` (it depends), points at the line where the compiler lost
track of a value, and ends with a `fix:` line. It closes with the share of
property accesses that run at full speed, counted separately for your code
and for packages in `node_modules`.

How to use it:

1. **Fix the first `warn:` entry and run the report again.** One fix often
   clears several entries, and the order changes as you go.
2. **Look at the line the entry names, not only the slow line.** The entry
   starts where the value lost its type: a `JSON.parse`, a spread, a `delete`.
3. **Read the totals as a trend, not a score.** The first line of
   `--explain=json` has `accesses.free` (full speed), `tested` (an extra
   check) and `byName` (a lookup). Each access counts once however often it
   runs, so one line in a hot loop matters more than a hundred at start-up.
4. **Profile the hot path rather than guess it.** The compiler does not run
   your code. To see which entries are on the path your traffic takes, run
   the compiled app with `BUN_OPTIONS="--cpu-prof-md"` (or `bun --cpu-prof-md
   server.ts` under the JIT) and match the hot functions to entries. The
   profiler slows compiled code a great deal (a static route of a compiled
   @bunnery/common app, driven without a socket, ran at 92 k requests/s
   profiled against 381 k without), so use it to find places, not to measure
   them.
5. **Measure the change in both modes.** Run the same load against
   `bun server.ts` and against the compiled executable, before and after,
   interleaving the runs.

Entries inside `node_modules` can only be fixed by that package's author. The
report shows at most 5 of them.

## Options and configuration

### Merge defaults into a literal that names every field

Avoid building options with spreads on every call:

```ts
const DEFAULTS = { retries: 3, timeout: 5_000, compress: true };

function send(body: string, options: Partial<typeof DEFAULTS> = {}) {
  const o = { ...DEFAULTS, ...options }; // a new shape for each set of keys the caller passes
  // …
}
```

Name every field instead, with a class or an explicit literal:

```ts
function send(body: string, options: Partial<typeof DEFAULTS> = {}) {
  const o = {
    retries: options.retries ?? DEFAULTS.retries,
    timeout: options.timeout ?? DEFAULTS.timeout,
    compress: options.compress ?? DEFAULTS.compress,
  };
  // …
}
```

| Merging per call | JIT | Compiled |
|---|---:|---:|
| `{ ...DEFAULTS, ...options }` | 16.3 M | 34.3 M |
| `Object.assign({}, DEFAULTS, options)` | 9.8 M | 116.8 M |
| A class whose constructor assigns every field | 123.8 M | 96.9 M |
| **An explicit literal naming every field** | **126.3 M** | **109.4 M** |

`Object.assign` is fast compiled but the slowest under the JIT, so it is not
the fix. Note that `??` treats `null` like a missing option. If a caller may
pass `null` on purpose, test `=== undefined` instead.

### Resolve options once, not on every request

Merging once, when the app starts, and reading the result per request is
already fast in both modes, however it is built. A spread kept and read per
call ran at 220.7 M / 282.0 M. Copying each option into a field of a class ran
at 244.6 M / 280.3 M (+11% / −1%). Keeping the caller's own object and applying
the default at each read was the one slow choice, at 125.9 M / 130.7 M
(−43% / −54%). So resolve defaults once, at the place you take the options.

### Freeze configuration once, never per request

Freezing an object once, at start-up, costs nothing to read: 281.3 M / 130.2 M
frozen, 281.9 M / 130.5 M not frozen.

Freezing a new object on every request is expensive in both modes:

| Per request | JIT | Compiled |
|---|---:|---:|
| `Object.freeze({ ...base, ...overrides })` | 24.1 M | 54.2 M |
| `Object.freeze({ a: …, b: … })`, an explicit literal | 24.7 M | 44.3 M |
| **The explicit literal, not frozen** (`readonly` in its type) | **172.4 M** | **89.2 M** |

If the point of the freeze is that nobody changes the object, a `readonly`
type says so at no cost.

## Objects that change over time

### Declare every field up front

Avoid starting from `{}` and adding fields when they are first set:

```ts
class Reply {
  options: { status?: number; statusText?: string } = {};
}
```

Declare each field at once, as `undefined`:

```ts
class Reply {
  options: { status: number | undefined; statusText: string | undefined } = {
    status: undefined,
    statusText: undefined,
  };
}
```

| | JIT | Compiled |
|---|---:|---:|
| `{}`, fields added when first set | 107.9 M | 92.5 M |
| **Every field declared up front** | **268.0 M** | **163.3 M** |

The same holds for a value you attach to some instances only. Avoid
`Object.defineProperty(instance, "extra", …)` on some instances and not
others: 82.0 M / 94.6 M. Declare the field on the class and assign it:
280.9 M / 130.8 M. A `WeakMap` keyed by the instance is slower than both, at
36.1 M / 30.5 M.

### Clear a field with `= undefined`, not `delete`

| | JIT | Compiled |
|---|---:|---:|
| `delete session.token` | 107.2 M | 93.9 M |
| **`session.token = undefined`** | **207.7 M** | **130.9 M** |

`delete` changes the object's shape, so later reads cannot be proven. The one
difference to keep in mind is that the key stays, so `"token" in session` and
`Object.keys(session)` still list it. Test the value, not the key.

### Update from a partial object field by field

Avoid `Object.assign(target, patch)` when the fields are known:

```ts
target.options = Object.assign(target.options, patch);
```

Assign each field the patch holds:

```ts
if ("status" in patch) target.options.status = patch.status;
if ("statusText" in patch) target.options.statusText = patch.statusText;
```

| | JIT | Compiled |
|---|---:|---:|
| `Object.assign(target, patch)` | 20.4 M | 20.1 M |
| **Each field, tested with `in`** | **159.0 M** | **142.3 M** |
| Each field, tested with `Object.hasOwn` | 96.9 M | 134.9 M |

`in` also finds inherited fields, which `Object.assign` does not copy. When
that difference matters, `Object.hasOwn` is the exact match, and still far
faster than `Object.assign`.

### Classes and literals are equally fine

A class whose constructor assigns every field and an object literal that
names every field both give the compiler a fixed shape. In the merge
benchmark above they ran within a few percent of each other under the JIT:
123.8 M / 96.9 M against 126.3 M / 109.4 M. Choose by what reads best. What
matters is that every instance gets the same fields in the same order.

## Copying and destructuring

### Copy with a function that names the fields, not `structuredClone`

| | JIT | Compiled |
|---|---:|---:|
| `structuredClone(entry)` | 535 k | 527 k |
| **`{ id: e.id, name: e.name, tags: e.tags.slice() }`** | **38.1 M** | **117.8 M** |

`structuredClone` also copies what you did not mean to copy. Keep it for
values whose shape you do not know.

### Name the fields rather than collecting the rest

| | JIT | Compiled |
|---|---:|---:|
| `const { inflate, ...parserOptions } = options` | 13.7 M | 99.0 M |
| **`const parserOptions = { limit: options.limit, encoding: options.encoding }`** | **213.2 M** | **130.8 M** |

A rest pattern copies every remaining key, whatever it is, so the result has
no fixed shape.

## Data from requests

### A JSON body read once: use it as it is

`JSON.parse`, `request.json()` and a validator's output return ordinary
objects, which the compiler cannot give a fixed shape. That does not mean you
should copy every body. When a handler reads each field of a parsed body once
and is done with it, a copy only adds work:

| Parse a body, then read every field once | JIT | Compiled |
|---|---:|---:|
| **Read the parsed object directly** | **3.0 M** | **4.1 M** |
| Copy it into your own objects first | 2.7 M | 3.3 M |

### A parsed value that joins your own objects: copy it where it enters

Copy when a parsed value goes on to live beside objects your code built: in
the same array, or through the same helper. Otherwise every read in that
shared code has to allow for both kinds.

```ts
const raw = (await request.json()) as Record<string, unknown>;
orders.push({
  id: Number(raw.id),
  customer: String(raw.customer),
  total: Number(raw.total),
});
```

| One parsed order among seven of the program's own, read by one helper | JIT | Compiled |
|---|---:|---:|
| `orders.push(parsed as Order)` | 178.4 M | 95.7 M |
| **Copy it into an `Order` literal where it enters** | **194.4 M** | **128.7 M** |

The `Number()` and `String()` calls also make the copy a check: a client that
sends `"total": "12"` gets a number, not a string that passes the type.

A body parsed once and then read many times, such as a cached document,
falls between the two: copying it ran at 47.3 M / 46.3 M against
27.1 M / 46.9 M uncopied. That is +75% under the JIT, and the same compiled
(−1%).

### Query strings, cookies and headers are records: read what you need once

`req.query`, `req.cookies`, `req.params` and the header maps are records
keyed by whatever the client sent, so their reads are lookups in both modes,
and nothing can change that. If a handler uses a value more than once, read it
into a local first:

```ts
const page = Number(req.query.page ?? 1);
```

Switching your own string-keyed tables from a record to a `Map` is not a clear
win. A record filled with computed keys ran at 39.7 M / 39.2 M. A `Map` ran at
45.0 M / 36.2 M (+13% / −8%), and `Object.create(null)` at 40.0 M / 35.4 M.
Choose by API, not by speed.

### Convert a built-in's string once

Strings that come from Bun's own objects, such as `request.url`, are not known
to be strings by the compiler. Converting one where it is read lets the code
after it use it as one:

```ts
const url = String(request.url);
```

| Read `request.url` and split it into path and query | JIT | Compiled |
|---|---:|---:|
| `request.url` used directly | 35.5 M | 25.2 M |
| **`String(request.url)` once, where it is read** | **35.4 M** | **43.0 M** |

**This helps only the compiled build. It costs the JIT nothing (−0%).**

## Calling Bun's own constructors

### Hand `new Response()` a fresh init, not an object you keep

When you build an init object, keep it, and pass it to `new Response(body,
init)`, the compiler has to assume Bun may read or change it in any way. So
every other place that touches that object loses its shape. Pass a fresh
literal instead:

```ts
return new Response(body, {
  status: state.status,
  statusText: state.statusText,
  headers: state.headers,
});
```

| | JIT | Compiled |
|---|---:|---:|
| `new Response(body, state.init)` | 7.5 M | 7.9 M |
| **`new Response(body, { status: …, headers: … })`** | **7.5 M** | **13.5 M** |

**This helps only the compiled build, at no cost to the JIT (+1%).** The same
holds for any object you hand to a Bun or Node.js API and keep using
afterwards.

## Asynchronous code

### Use `async`/`await` rather than `.then` chains

| Three asynchronous steps over one context object | JIT | Compiled |
|---|---:|---:|
| `.then((c) => …)`, the context passed along as an argument | 6.1 M | 11.6 M |
| `.then(() => …)`, the context taken from the closure | 5.4 M | 11.6 M |
| **`async` function with `await`** | **6.2 M** | **61.9 M** |

The JIT runs both forms at the same speed. The compiled build runs `await`
five times faster. A closure over the context is the worst of the three: it
also costs the JIT 12%, and the report flags the captured object.

## Loops and helpers

These made a small difference, or a mixed one. They are listed so you do not
spend time on them.

- **Integers.** Fields typed with Bun's `int32` type (`import type { int32 }
  from "bun"`, present in Bun 1.4.6-canary.1; under the JIT it is a plain `number`) and
  stored with `| 0` ran at 12.4 M / 17.8 M, against
  11.9 M / 13.9 M as plain `number` (+4% / +28%). Worth it in a counter or
  parser loop, not elsewhere.
- **One helper for several shapes.** Reading the fields where the kind is
  known and passing them to a shared helper ran at 112.9 M / 108.4 M, against
  104.2 M / 105.6 M for one helper taking every kind (+8% / +3%). It is a
  small gain: do it only in a hot loop.
- **`array.some(fn)` against a `for…of` loop** is mixed: the loop was +24%
  under the JIT and −11% compiled (33.7 M / 85.3 M against 41.8 M / 76.0 M).
  Keep whichever reads better.
- **`array.map(fn)` against pushing in a loop**: keep `map`. Pushing was −3%
  under the JIT and −19% compiled (17.4 M / 21.0 M against 16.8 M / 16.9 M).

## What bunnery does for you

@bunnery/common's own request path already follows this guide, so your
handlers start from fixed shapes:

- **The request URL.** `BunRequest` converts `request.url` to a string once,
  where it splits the path from the query.
- **The query string.** `req.query` is parsed with one frozen, fixed set of
  parser options when you have not set your own. Before, the default options
  were merged again on every request.
- **The response.** `res.option()` sets each field it is given instead of
  calling `Object.assign`, and `BunResponse` hands `new Response()` a fresh
  init rather than its own options object.
- **The router.** A request that waits on an `async` handler, a stream or a
  timeout is tracked in objects of one class, with every field declared up
  front.

Measured with Bun 1.4.6-canary.1+b05d24ecf on an i9-11900H, one core. A
@bunnery/common app was served through `adapter.fetch()` without a socket,
before and after these changes, in 5 interleaved rounds. Each figure is the
median of the per-round ratios:

| Scenario | JIT | Compiled |
|---|---:|---:|
| A static route | −0.2% | +1.3% |
| A route with a parameter | −0.5% | +2.7% |
| One route among 1,000 | +0.4% | +3.6% |
| Three middleware, then a route | −1.3% | +0.7% |
| A small JSON body read, answered as JSON | −0.7% | +0.2% |
| A JSON body and query validated with zod | +3.1% | +1.4% |

The JIT figures are within the run-to-run noise of this measurement, about
±1.5%.

The public shapes, messages and options of the packages are unchanged.

What it cannot do for you:

- **The gap with the JIT.** Compiled code is still slower than warm JIT code
  (see [What still costs](#what-still-costs-whatever-you-write)).
- **Your handlers.** What a handler does with `req.body`, `req.query` and its
  own objects is up to the patterns above.
- **Records keyed by the client.** Headers, query, cookies and params stay
  records, because their keys are not known before the request arrives.
