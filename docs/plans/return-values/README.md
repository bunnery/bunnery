# Return values as responses, opt in

**Status:**
- Written on 2026-12-09 against `develop` at `e403cb78`, at the user's request
  ("plan opt-in"). PR-R1 merged as #1099, the hint as #1106.
- PR-R3 (§6.1) merged as #1107 (develop `cf392145`), approved by the user
  on 2026-12-09 with PR-R3b straight after. Two choices made while building
  it: a returned value is held to the declared `200`'s `send()` body (a
  JSON media type's wire input, a text one's string, a `Response`), not
  `json()`'s alone, since a returned string is sent with `res.send()`; and
  an error is recognised by its shape in the types (any object type with
  `name` and `message`), the only test TypeScript has.
- PR-R3b (§6.2 to §6.7) built on `feat/returns-r3b` over `cf392145`. The
  maintainer's choices while it was built (popups relayed by the
  coordinator, 2026-12-09):
  - **The wide verb overloads refuse a `returns()`-marked handler** (option
    A): `WithoutReturns<…>` on every untyped `(path, ...callbacks)` and
    `(...callbacks)` overload of `BunRouter` and the Nest adapter, so a
    marked handler is checked by a typed overload or does not compile. Two
    shapes have no typed overload and are refused, each documented with its
    workaround in the package README: a marked 4-argument error handler on a
    verb route, and a marked handler after **10 or more** callbacks (nine
    still compile: a plain callback fills the validator's place).
  - **`ServeStaticError`** is a generic constructor over a non-generic
    instance type, as `lib.d.ts` types `Error` and `Map`:
    `new ServeStaticError(404)` has `status: 404`, `instanceof` narrows to
    `400 | 403 | 404` (a generic class narrowed by `instanceof` is
    `ServeStaticError<any>`, measured), and `class X extends
    ServeStaticError<403>` works. The run-time class is unchanged. This
    replaced an earlier answer (a non-generic class with the plain union),
    which the maintainer changed the same day.
- PR-R4 built on `feat/returns-r4` over develop `bf7168bf`. It needed no
  library change: `generateOpenApi` already documented a `returns()` table
  as the route's declared responses. It adds the proof: every kind of table
  is documented exactly as the same table given to a validator's
  `responses` (`packages/common/__tests__/returnsOpenApi.test.ts`, with
  `listRoutes()`), and a `bun-client generate` round trip, a committed golden
  generated from a registry of `returns()` tables
  (`packages/client/__tests__/codegen/fixtures/returns.ts`), whose statuses
  and received bodies equal `RoutesOf`'s route by route
  (`returnsParity.type-test.ts`), and which drives a client through the
  registry's router. Two differences are pinned, not fixed: a table-less
  `returns()` route is `{ 200: unknown }` in the generated map (its statuses
  are in its types alone), and `responseHeaders` exist in the generated map
  only until PR-R6 gives `RoutesOf` the view.
- PR-R6 built on `feat/returns-r6` over develop `610a3604`. Choices made
  while building it, for the coordinator to confirm:
  - **A plain value, or a `reply()` naming no `type`,** is held to the
    status's JSON media types' input when it declares one, else to any of
    its media types' (§7.2's "a plain value is the table's
    `application/json`"); with several non-JSON media types and no JSON one,
    any of them, as R3b had it.
  - **Declared response headers are exact for a plain status**: each
    required one must be given and one the status does not declare is
    refused (a named compile error); a status that declares none takes any
    headers, and a `variants()` status takes its variant's headers, each
    optional, since the router fills the discriminant.
  - **A `reply()` to an `sse()` status, or a plain value under one,** is
    refused with a named compile error that says to answer with
    `res.sse()`; `undefined` stays allowed.
  - **`RoutesOf`'s `responseHeaders`** leaves a `variants()` status out, as
    the OpenAPI writer does, and is present on an entry only when some
    status has headers, as the generator writes it.
  - **The discriminator** is added in a pass over the finished document
    (`lib/docs/discriminator.ts`): every request and response body and
    every named component. It changes the `typesHash` of any document with
    a qualifying union (the client's fixture goldens were regenerated).
- PR-R7 built on `feat/returns-r7` over develop `a24ceff0` (PR-R6 merged as
  #1122). Choices made while building it, for the coordinator to confirm:
  - **A result's `headers` holds every response header**, by lower-case
    name (`Object.fromEntries(response.headers)`), typed by the status's
    declared ones over `Record<string, string | undefined>`: a client over
    `RoutesOf` has no manifest to name the declared ones at run time.
  - **`responseMedia` is written only for a route where some status declares
    two or more media types** (generator and `RoutesOf` alike), and then for
    every status with a body. `accept` takes those media types, or any string
    on a route without `responseMedia`, and is not threaded into `./query`.
  - **arktype needs no change**: it finds a union's discriminant itself
    (checked: the issue names the tagged member's field), so its module keeps
    the plain union; zod gets `z.discriminatedUnion` when each member is an
    object requiring the tag as a distinct string `const`.
- PR-R5 built on `feat/returns-r5` over develop `a24ceff0` with PR-R7's
  diff applied: `examples/common/02-routing/return-tables.ts` (R3, R3b, R4),
  `return-variants.ts` (R6) and `14-typed-client/returns-client.ts` (R3,
  R3b, R7), beside R1's `return-values.ts`; the site guide's content handed
  to the docs agent.
- A TypeScript limitation met in PR-R3b, measured on TypeScript 6.0 and 7: a
  generic call written in the argument position of an overload with an
  uninferred type parameter (the plain `(path, handler)` overload's
  `TShape = EmptyShape`) types its context-sensitive arrow with `never`, so
  `app.get("/:id", returns(table, (req) => …))` had `req: never`. The
  generated `(path, handler)` overload now names `EmptyShape` directly, and
  the verbs' implementation signatures take any function
  (`AnyRouteFunction`, local) so that overload stays compatible with them.
- **The user decided the first version's questions** on 2026-12-09,
  accepting every recommendation ([§9](#9-decisions-the-user-2026-12-09)),
  and asked for two additions: typing a handler that answers with several
  statuses ([§6.2](#62-several-statuses-what-a-plain-return-type-cannot-say)
  to [§6.7](#67-type-test-sketches)), and response variants of every kind
  ([§7](#7-response-variants)). The user accepted every recommendation for
  the questions those raised too ([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09)). Nothing is open.
- The hint that comes first is built separately, on
  `feat/return-value-hint`: a route handler that returns a value and then
  times out logs one `warn` for its route (see [§1](#1-today)). It changes no
  answer and adds no option. PR-R1 does not depend on it; once both have
  landed, the hint's text names `returns()` (decision 12).

## In plain words

**Today** a handler's return value is ignored, as in Express:

```ts
app.get("/obj", () => ({ hello: "world" }));   // never answers
```

The request waits for `next()` or a response until the adapter's request
timeout fails it with a `500` (or forever, with no timeout set).

**This plan** lets a route opt in, so that what its handler returns (or what
its promise resolves to) is sent when the handler itself sent nothing:

```ts
app.get("/obj", returns(() => ({ hello: "world" })));   // 200, JSON
```

- An object or an array is sent as JSON, a string as text, a `Response` as
  it is. `undefined` and `null` send nothing, and the route waits as it does
  today.
- A route that does not opt in behaves exactly as today. @bunnery/nest is
  never affected: Nest sends its handlers' values itself.
- A `defineRoutes()` handler's return type becomes its `200` response type,
  so `RoutesOf` and the typed client see it with no declaration.
- A handler with several outcomes returns `reply(404, body)` for each one
  that is not the `200`, so its route's type lists every status and body;
  `returns({ 200: User, 404: NotFound }, handler)` also checks each one
  against its schema and documents them all in OpenAPI.
- `reply()` takes the rest of a response too: a media type, headers and a
  named variant (`reply(201, user, { headers: { location } })`), typed and
  documented the same way.
- The work sits on the path a handler takes when it has **not** responded,
  which today ends in a park. A handler that responds, as every route does
  today, runs the same code as before.

## Contents

1. [Today](#1-today)
2. [Prior art](#2-prior-art)
3. [The option's shape](#3-the-options-shape)
4. [The conversions](#4-the-conversions)
5. [How it meets the rest of the pipeline](#5-how-it-meets-the-rest-of-the-pipeline)
6. [Typing: defineRoutes, the typed client and OpenAPI](#6-typing-defineroutes-the-typed-client-and-openapi)
7. [Response variants](#7-response-variants)
8. [Speed](#8-speed)
9. [Decisions (the user, 2026-12-09)](#9-decisions-the-user-2026-12-09)
10. [The PRs](#10-the-prs)
11. [Decisions on the later questions (the user, 2026-12-09)](#11-decisions-on-the-later-questions-the-user-2026-12-09)

## 1. Today

`BunRouter.#run` (`packages/common/lib/BunRouter.ts`) calls each layer and
keeps what it returned in `LayerStep.returned`:

- **A synchronous return** is stored, then, if the layer has not finished
  (no `next()`, no complete response, no open stream), the pipeline parks
  on it (`#park`).
- **A promise** parks the pipeline at once unless the layer already
  finished; when it settles, `#resume` stores the value in `step.returned`
  and parks again if the layer has still not finished.
- **The park ends** on `next()`, a response, a stream's end, or the
  `timeout` the adapter passes (its `requestTimeout`, `0` by default: no
  limit). A timeout throws `Request Timedout`, answered as a `500` by the
  adapter's final handling.

The hint (`feat/return-value-hint`) reads `step.returned` on that timeout
only: when the waited-on layer is a route handler and returned something
other than `undefined`, it logs once per route:

> `GET /obj: the handler returned an object and sent no response before the request timed out. @bunnery/common ignores a handler's return value: respond with res.json(), res.send() or res.end().`

Two facts the design rests on, both read from the code:

- **The return value is already captured**, sync and async, and read only
  when a layer has not finished. Converting it there costs a request that
  responds nothing.
- **`res.send(response)` already passes a native `Response` through**,
  merging in only the headers the `Response` lacks
  (`BunResponse.send`). "A `Response` as it is" needs no new sending code.

## 2. Prior art

As each framework documents it; to be re-read against their source before
PR-R1, not relied on from memory.

| Framework | Return value |
|---|---|
| Express 4 and 5 | ignored; a rejected promise goes to the error handlers (Express 5) |
| Fastify | an async handler's resolved value is sent (objects through its serializer); sending with `reply.send()` **and** returning a value warns that the reply was already sent; resolving `undefined` without sending is an error |
| Hono, `Bun.serve` routes | the handler must return a `Response` (Hono's `c.json()` builds one) |
| Elysia | any value is mapped: an object to JSON, a string to text, a `Response` as it is |
| Koa | ignored; the body is `ctx.body` |
| NestJS | the controller's value is sent by Nest's router (`@Res()` turns it off) |

So the opt-in puts @bunnery/common between Express (its model) and Elysia or
Fastify (the ergonomics), without breaking the Express semantics the
package promises by default.

## 3. The option's shape

Three shapes, not exclusive.

### 3.1 A per-handler marker: `returns(handler)` (decided)

```ts
import { returns } from "@bunnery/common";

app.get("/users/:id", returns(async (req) => db.user(req.params.id)));
app.post("/users", validate({ body: NewUser }), returns(async (req, res) => {
  res.status(201);
  return db.insert(req.body);
}));
```

- `returns(fn)` returns `fn` itself with a symbol property set (no wrapper,
  so arity, identity and the 4-argument error-handler rule are unchanged),
  and with a phantom type carrying `Awaited<ReturnType<fn>>` for
  [§6](#6-typing-defineroutes-the-typed-client-and-openapi).
- The router reads the marker only where it already reads `step.returned`,
  so an unmarked route pays nothing ([§8](#8-speed)).
- **It travels with the handler**: the same function works in any router,
  mounted anywhere, and in a `defineRoutes()` registry.
- **It is visible at the route**, so a reader of a route knows its value is
  sent, and Express code pasted next to it keeps Express's meaning.
- Marking the function itself means a function shared between two routes is
  marked for both. That is the intent of a marker; a test pins it.

### 3.2 A router or adapter option: `returnValues: true` (not built)

Kept as an alternative considered; decision 1 chose §3.1 alone.

```ts
const app = new BunHttpAdapter(0, { returnValues: true });
const api = new BunRouter({ returnValues: true });
```

- Every route handler registered on **that** router converts its value.
  It is read at registration, onto the route, never per request, so a
  sub-router built with it keeps it wherever it is mounted, and a parent's
  option does not reach into a sub-router built without it.
- It changes the meaning of every route at once, including middleware-style
  route callbacks that return something incidental (`return next()` returns
  `true`; `return res.status(204)` returns `res`). [§4](#4-the-conversions)
  makes both of those send nothing, but other incidental values would start
  being sent. That is the risk the per-handler marker avoids.

### 3.3 A `defineRoutes()` option (not built)

```ts
export const users = defineRoutes("/users", (r) => ({ … }), { returnValues: true });
```

The registry's builder already owns a fresh `BunRouter`, so this is §3.2
scoped to one registry. It reads well where typing matters most
([§6](#6-typing-defineroutes-the-typed-client-and-openapi)).

**Decided** (decision 1): §3.1 only, named `returns`. §3.2 and §3.3 are
not built.

## 4. The conversions

Applied only when the handler has **not** finished: no `next()`, no complete
response, no open stream ([§5](#5-how-it-meets-the-rest-of-the-pipeline)).

| Returned (awaited) | Sent | Notes |
|---|---|---|
| `undefined` | nothing | waits, as today |
| `null` | nothing | the user's rule, kept by decision 3 (not `204`, not the JSON `null`); inside `reply()` it means no body (§6.3) |
| the request's `res` | nothing | `return res.status(201)` and `return res.json(…)` are common; the first must not be read as a body, the second has already sent |
| a `Response` | `res.send(value)` | passed through as it is, with headers set on `res` merged in where it lacks them (today's `send`) |
| a string | `res.type("txt")` unless a type is set, then `res.send(value)` | `text/plain; charset=utf-8` (decision 2); Express's `send(string)` would say `text/html` |
| a plain object, an array, a class instance with `toJSON` | `res.json(value)` | through the route's response contract, when it declares one |
| a number, a boolean | `res.json(value)` | decision 4; `send(42)` would send the text `42` |
| `Uint8Array`, `ArrayBuffer`, `Blob`, `ReadableStream` | `res.send(value)` | decision 4 |
| an `Error` | `next(error)`: the error handlers | decision 5; otherwise it would be sent as `{}` |
| a `Reply` (`reply(status, body, options?)`) | its status, then its body by the rows above | §6.3, §7; PR-R3b |
| a function, a symbol, a bigint | nothing, and a `warn` once per route | a value that cannot be a body is a bug |

**The status** is whatever `res` holds, `200` unless the handler set one:
`res.status(201); return created` sends `201`. A `reply()` sets its own
status (§6.3).

## 5. How it meets the rest of the pipeline

- **`res` already sent.** The value is ignored. A value other than `res`
  and `undefined` returned after sending is probably a mistake (Fastify
  warns), so it logs one `warn` per route (decision 6).
- **An open stream** (`res.write()`): ignored; the stream's own end finishes
  the layer, as today.
- **`next()` called** (with or without an argument): ignored. The layer
  handed on; sending its value as well would answer twice. The value is
  dropped silently (decision 8). `return next()` is the common case and
  returns `true`.
- **A promise still pending** when `next()` or a response arrives: the
  pipeline moves on as today, and the late value is dropped (a late
  rejection is logged, as today).
- **Error handlers.** A marked 4-argument handler converts its value the
  same way, so an error handler can `return { error: … }` (decision 7). The
  conversion runs inside error mode, so a send there is an ordinary error
  handler's send.
- **Middleware** (`use()`) never converts: only route handlers, as the hint.
- **A thrown error or a rejected promise**: error mode, unchanged.
- **The request timeout**: unchanged; a marked handler that returns nothing
  and never responds still times out, and the hint still fires for an
  unmarked one. Once `returns()` exists the hint names it as the other fix
  (decision 12; a reworded warning, listed in PR-R1's change report).
- **HEAD.** A route answered by its GET handler converts as for GET; the
  existing `HEAD` handling drops the body and keeps the type and length
  (`#respondToHead`, `toFetchResponse`). Tests cover served and socket-free
  `fetch()` for each row of §4.
- **`deferBody`**: unchanged; the body is read before the first route
  handler, as today.
- **Response contracts** (`validate({ responses })`, `describe`): an
  object goes through `res.json()`, so it is checked against the declared
  `200` like any other `json()` call, and refused the same way.
- **@bunnery/nest.** Nest registers its own callback per route, which sends
  the controller's value through the adapter's `reply()` and resolves to
  `undefined`, so nothing here can fire for a Nest route (the hint's Nest
  test, `packages/nest/__tests__/returnHint.nest.test.ts`, pins that).
  @bunnery/nest stays out (decision 10).
- **WebSocket handlers and SSE** are out of scope (§7.5).

## 6. Typing: defineRoutes, the typed client and OpenAPI

### 6.1 One status: the return type is the `200`

**In `defineRoutes()`.** `RoutesOf` reads each definition's `responses`
from its validator's shape, `{ 200: unknown }` when none is declared
(`packages/common/lib/defineRoutes.ts`, `RouteEntryOf`), and its `receive`
view (what the client reads) from the validator's schemas through
`ReceivedResponses`. A `returns()` handler carries a phantom
`__returns: Awaited<R>`:

- with no declared `responses`, the definition's `responses` becomes
  `{ 200: R }` and its `receive` `{ 200: Jsonify<R> }` for an object, a
  string for a string, and `unknown` for a `Response` (its body is opaque);
- with declared `responses`, the declaration wins, and the handler's return
  type must be assignable to the declared `200`'s wire input, the same rule
  `res.json()` follows today (`JsonBodyFor`), so a drift is a compile error
  ([§6.6](#66-the-compile-errors)).

`RoutesOf` is the typed client's route map, so the client reads the type
with no generation step.

**Statement-style routes** (`app.get(path, returns(h))`) have no registry
type to feed; the verb overloads need no change for this, since `returns()`
gives back a function of the handler's own type.
`generate-verb-overloads.ts --check` stays green.

**OpenAPI.** Types do not exist at run time, so the document cannot see a
return type. Without a schema the operation's `200` is documented as today:
from `describe({ responses })` or the validator, otherwise unspecified. With
one, `returns(User, handler)` (shorthand for `returns({ 200: User },
handler)`, [§6.5](#65-returnstable-handler-a-schema-per-status)) documents
it, and `bun-client generate` reads it like any declared response.

### 6.2 Several statuses: what a plain return type cannot say

```ts
returns(async (req) => {
  const user = await db.user(req.params.id);
  if (!user) return { code: "NOT_FOUND" };
  if (user.banned) return new Response("gone", { status: 410 });
  return user;
});
```

TypeScript infers `Promise<User | { code: string } | Response>`: one union,
which §6.1 would file under `200`. Three things are lost:

- **the status of each body** exists only at run time (`res.status()` is a
  call, not a type), and a `Response`'s status is not in its type at all;
- **a returned `Error`** goes to the error handlers (decision 5), so the
  body sent is the error handler's, not the route's;
- **OpenAPI sees schemas, never types**, so no inferred type reaches the
  document.

So a handler with several outcomes says which status each one is
([§6.3](#63-replystatus-body)), and, to be documented, gives a schema per
status ([§6.5](#65-returnstable-handler-a-schema-per-status)).

### 6.3 `reply(status, body)`

```ts
import { reply, returns } from "@bunnery/common";

r.get("/:id", returns(async (req) => {
  const user = await db.user(req.params.id);
  if (!user) return reply(404, { code: "NOT_FOUND" as const });
  if (user.banned) return reply(410);
  return user;                         // a plain value is the 200
}));
// RoutesOf: responses: { 200: User; 404: { code: "NOT_FOUND" }; 410: undefined }
```

- **The value.** `reply(status, body?, options?)` returns a frozen
  `Reply<S, B>` instance (`options` are [§7](#7-response-variants)'s:
  media type, headers, variant). `status: S` is a literal, through a `const`
  type parameter. It is a class, not a tagged plain object, so the router
  recognises it with one `instanceof` and a user's own `{ status, body }`
  object is never taken for one: that is sent as JSON like any object.
- **The type.** The handler's return type is a union TypeScript keeps apart
  by `S`: `User | Reply<404, {…}> | Reply<410, undefined>`. A type
  `ResponsesOfReturn<R>` maps it to a status table: each `Reply<S, B>` to
  `S: B` (several replies with one status join into a union under it), and
  every other member except `undefined`, `null`, `void`, `BunResponse` and
  `Response` to `200`. That table is the definition's `responses`, and its
  `Jsonify`'d form its `receive`: **the shape `RoutesOf` already gives a
  validator's declared table**, so `createClient<RoutesOf<typeof users>>()`
  needs nothing new.
- **The client.** @bunnery/client's results already narrow on the status of
  a declared table: a declared 2xx is `{ ok: true, status, data }`, a
  declared error status `{ ok: false, status, error }` (an `HttpError` under
  `throwOnError`), and a status the map lacks throws
  `UnexpectedStatusError`. A table inferred from `reply()` is a declared
  table to the client, so `if (!r.ok && r.status === 404) r.error.code`
  narrows with no change to the client. One test in PR-R3b pins it.
- **A `Response`** stays opaque: its status is not in its type. Returned as
  a plain value it is typed `unknown` under `200`, which may be wrong.
  `reply()` does not take one as its body: the types refuse it, and at run
  time a `Reply` holding a `Response` fails with a `TypeError` naming the
  route, through the error handlers.

**At run time** a returned `Reply` is converted in the same branch as any
value (§4, §5), so only when the handler has not finished:

1. `res.status(reply.status)`. **The reply's status wins** over an earlier
   `res.status()`, because it is the explicit one. Headers and cookies set
   on `res` are kept.
2. Its options, when given (§7): headers, then the media type, then the
   variant's name.
3. The body by §4's rows: an object or array as JSON, a string as text,
   bytes as they are. `undefined` or `null` sends the status with **no
   body** (`res.end()`), unlike a plain `undefined`, which sends nothing and
   waits: `reply(204)` answers.

A plain value keeps `res`'s status (`res.status(201); return created` sends
`201`), but its type is filed under `200`, since a `res.status()` call is
not visible to types. `reply(201, created)` is the typed spelling, and the
README says so.

`reply()` checks its status when it is called: an integer from 100 to 599,
else a `RangeError` at the handler's line rather than at the send. Returned
from a marked error handler (decision 7) it works the same. A `Reply`
returned after the response was sent is ignored with decision 6's warning.
`HEAD` drops its body as for any `GET` answer.

### 6.4 Returned errors

Decision 5 sends a returned `Error` to the error handlers. For its status to
reach the types, the error must carry a literal `status` type.

**What @bunnery/common has today** (read from `lib/`): no general HTTP error
class (no counterpart to `http-errors`' `createError`), only the errors of
its own features:

| Class | `status` type | Literal? |
|---|---|---|
| `PayloadTooLargeError` (`BunRequest.ts`) | `413 as const` | yes |
| `UploadError` (`multipart/errors.ts`) | `400 \| 413` | a union of literals |
| `ServeStaticError` (`serveStatic.ts`) | `number`, though its constructor takes `400 \| 403 \| 404` | not yet; feasible (below) |
| `ValidationError` (`BunValidate.ts`) | `number`, from `validate()`'s `status` option (any number, `400` by default) | no, and a type parameter would not help: `validate()` creates it, not the handler |
| `ConfigError`, `TimeoutError`, `ThrottleStoreError`, `DecompressionError` | none | not HTTP answers |

**`ServeStaticError` can take a literal** without breaking anyone:
`class ServeStaticError<S extends 400 | 403 | 404 = 400 | 403 | 404>`, with
`status: S` and `statusCode: S`. Code reading `.status` still gets a number;
both fields are `readonly`, so no assignment breaks; only a subclass
redeclaring `status` as `number` would, and the repository has none. The
consumer check covers the declaration.

The rule:

- **A returned error whose `status` type is a literal, or a union of
  literals,** adds those statuses to the table. Its body there is `unknown`
  unless the route's table (§6.5) or the router's `commonResponses`
  declares that status, because the error handler writes it, not the route.
- **A returned error whose `status` is `number`, or which has none,** adds
  nothing: its status is not known until run time.
- **A thrown error is invisible to types.** TypeScript has no checked
  exceptions: a `throw` is not part of a function's type, so nothing can
  read it. The README says so plainly, and says to return a `reply()` (or
  an error with a literal status) where the status should be typed.

The useful case, a route's own typed "not found", is `reply(404, body)`,
not an error class; returning a `PayloadTooLargeError` from a handler is
rare. A general HTTP error class for handlers would be a new public name
([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09), decision 2).

### 6.5 `returns(table, handler)`: a schema per status

```ts
const User = z.object({ id: z.string(), name: z.string() });
const NotFound = z.object({ code: z.literal("NOT_FOUND") });

r.get("/:id", validate({ params: IdParams }),
  returns({ 200: User, 404: NotFound, 410: null }, async (req) => {
    const user = await db.user(req.params.id);
    if (!user) return reply(404, { code: "NOT_FOUND" }); // checked against NotFound
    if (user.banned) return reply(410);
    return user;                                          // checked against User
  }));
```

- **The table is a validator's `responses` table**, with the same shapes
  and rules: a schema as shorthand for `{ content: { "application/json": … } }`,
  the full `{ headers, cookies, content }` form, `null` for no body,
  `variants()`, and the router's `commonResponses` merged under it. A
  single schema, `returns(User, handler)`, is shorthand for
  `{ 200: User }` (a Standard Schema has `~standard`, a DTO class is a
  function, a table is neither). Reusing the table means one JSON Schema
  conversion, one OpenAPI writer and one client reading: each status is
  documented, and so reaches `bun-client generate`'s map, exactly as a
  validator's table does today.
- **Each `reply(S, body)` is checked against status `S`'s wire input**
  (`WireInput`, what `res.json()` is held to through `JsonBodyFor`); a plain
  value against `200`'s.
- **At run time** the table installs the response gate a validator's table
  installs (`installResponseGate`), so the router's `responseValidation`
  setting decides whether a sent body is checked ([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09),
  decision 1).
- **One table per route.** With a validator's `responses` as well, the two
  must not both declare a status ([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09), decision 3).
- **`returns(handler)` without a table** after a validator that declares
  `responses` is checked against the validator's table
  ([§6.6](#66-the-compile-errors)).

### 6.6 The compile errors

A handler is refused at compile time when it can return:

| What | Checked against | Error |
|---|---|---|
| `reply(S, …)` with `S` not in the table | `returns(table, h)`'s table, or the validator's `responses` | `TS2345` on the `returns()` call |
| `reply(S, body)` whose body is not `S`'s wire input | the same | `TS2345` |
| a plain value when the table has no `200`, or one that is not `200`'s input | the same | `TS2345` |
| a returned error whose literal status is not in the table | the same | `TS2345` |
| `reply(S, new Response())` | any | `TS2345` (§6.3) |

Where the check lives:

- **`returns(table, h)`** checks inside its own signature: `h`'s return
  type is constrained to `ReturnFor<typeof table>`, the union of the allowed
  `Reply<S, WireInput<…>>`, `200`'s input, `undefined | void`,
  `BunResponse`, errors whose literal statuses the table lists, and errors
  whose `status` is not a literal. Self-contained, so it works in `app.get`
  and in `defineRoutes()` alike.
- **`returns(h)` after a validator's `responses`** has no table of its own,
  so the check needs the route's declared table, which only the verb
  overloads and the `defineRoutes()` builder see. That changes the
  generated overloads (`generate-verb-overloads.ts`) and the builder, so it
  is spiked first in PR-R3b, against the constraints `CLAUDE.md`'s "Typed
  routes" records: a handler position that constrains its return type must
  not make the overload drop out and leave the call untyped. If the spike
  shows it does, the fallback refuses the combination (a table-less
  `returns(h)` after a declared `responses` is a compile error saying to
  pass the table to `returns()`), so no route is left unchecked.
- **`returns(h)` with no table anywhere** infers its table (§6.3), and
  there is nothing to check it against.

### 6.7 Type-test sketches

In `packages/common/__tests__/returnValues.type-test.ts`, run by
`bun run check`, with the repository's `Equal`/`Expect` helpers. Each
`@ts-expect-error` is a negative control: if its error stops appearing, the
check fails.

```ts
// A plain value is the 200.
const one = defineRoutes("/u", (r) => ({ get: r.get("/:id", returns(() => user)) }));
type One = RoutesOf<typeof one>["GET /u/:id"];
type _1 = Expect<Equal<One["responses"], { 200: User }>>;

// reply() keeps each status apart; two replies with one status join.
const many = defineRoutes("/u", (r) => ({
  get: r.get("/:id", returns(async () =>
    pick() ? reply(404, { code: "NOT_FOUND" as const })
    : pick() ? reply(404, { code: "GONE_AWAY" as const })
    : pick() ? reply(204)
    : user)),
}));
type Many = RoutesOf<typeof many>["GET /u/:id"];
type _2 = Expect<Equal<Many["responses"],
  { 200: User; 404: { code: "NOT_FOUND" } | { code: "GONE_AWAY" }; 204: undefined }>>;
type _3 = Expect<Equal<Many["receive"][200], Jsonify<User>>>; // a Date field is a string

// The client narrows on the status.
const client = createClient<RoutesOf<typeof many>>();
const res = await client.get("/u/:id", { params: { id: "1" } });
if (!res.ok && res.status === 404) {
  type _4 = Expect<Equal<typeof res.error, { code: "NOT_FOUND" } | { code: "GONE_AWAY" }>>;
}

// A returned error with a literal status joins the table, its body unknown.
const errs = defineRoutes("/e", (r) => ({
  post: r.post("/", returns(() => (big() ? new PayloadTooLargeError(10) : ok))),
}));
type _5 = Expect<Equal<keyof RoutesOf<typeof errs>["POST /e"]["responses"], 200 | 413>>;
// A thrown one does not: the README's claim, pinned.
const thrown = defineRoutes("/t", (r) => ({
  get: r.get("/", returns(() => { if (big()) throw new PayloadTooLargeError(10); return ok; })),
}));
type _6 = Expect<Equal<keyof RoutesOf<typeof thrown>["GET /t"]["responses"], 200>>;

// A table checks each reply, and documents every status.
returns({ 200: User, 404: NotFound }, () => reply(404, { code: "NOT_FOUND" }));
// @ts-expect-error 410 is not in the table
returns({ 200: User, 404: NotFound }, () => reply(410));
// @ts-expect-error the 404 body is not NotFound's input
returns({ 200: User, 404: NotFound }, () => reply(404, { code: "NOPE" }));
// @ts-expect-error no 200 is declared, so a plain value is refused
returns({ 404: NotFound }, () => user);
// @ts-expect-error 413 is not declared
returns({ 200: User }, () => new PayloadTooLargeError(10));
// @ts-expect-error a Response carries its own status
reply(200, new Response("x"));

// A validator's table checks a table-less returns() (or refuses it: §6.6).
app.get("/v", validate({}, { responses: { 200: User } }),
  // @ts-expect-error 404 is not declared by the validator
  returns(() => reply(404, { code: "NOT_FOUND" })));
```

The runtime tests beside them (`returnValues.test.ts`), served and through
`fetch()`, `GET` and `HEAD`:

- each `reply()` case of §6.3;
- `res.status(201)` then `reply(404)` sends `404`; `res.status(201)` then a
  plain value sends `201`;
- `reply(204)` answers with no body, where a plain `undefined` waits;
- a table under `responseValidation: "error"` refuses a body that drifts at
  run time (a cast past the types), as a validator's table does;
- `generateOpenApi` lists every status of a table, and `bun-client
  generate` over that document writes the same statuses `RoutesOf` infers.

## 7. Response variants

"Variant" covers five things a response can vary by. What exists today, read
from the code and measured on 2026-12-09 with `generateOpenApi` on develop
`e403cb78`:

- **@bunnery/common's `variants()`** already declares several whole
  responses under one status (a body, headers and media types each), picked
  by `res.variant(name)`, a discriminant header or cookie (`by`), or a
  `when(valid, req)`; the OpenAPI writer emits them as a `oneOf` per media
  type with an `x-variants` table.
- **Several media types under one status** are already a table's
  `content: { "application/json": …, "text/csv": … }`, listed one per media
  type in the document.
- **Response headers** are already a table's `headers` part, documented as
  OpenAPI response headers (`location`, `required: true`).
- **A union body** converts as the library writes it: a zod
  `discriminatedUnion` became `oneOf`, a plain `z.union` `anyOf`. **Neither
  had a `discriminator`**, though every member had a `const` tag.
- **@bunnery/client's generator** writes a status's media types as one
  union of their types (JSON as its schema, `text/*` as `string`, anything
  else as `Blob`, a stream as `AsyncIterable`), and reads the body by the
  `Content-Type` that arrives. It types `const` as a literal, so a `oneOf`
  of tagged members narrows on the tag. It sends no `Accept` of its own on
  an HTTP call (only `sse()` and GraphQL set one). It writes each status's
  declared headers into the entry's `responseHeaders` and **checks** them on
  arrival, but a result does not expose them typed: they are read from
  `r.response.headers`, a plain `Headers`. `RoutesOf` has no
  `responseHeaders` at all.

So most of the server side exists; what `returns()` adds is a way to
**return** each kind, typed, and what is missing is on the document's and
the client's side. Each kind below lands after PR-R3b, so PR-R1 stays the
runtime alone.

### 7.1 Several bodies under one status

```ts
returns({ 200: z.discriminatedUnion("kind", [UserView, TeamView]) }, (req) =>
  req.params.kind === "team" ? { kind: "team" as const, name } : { kind: "user" as const, id });
```

- **TypeScript:** the union of what the handler returns under `200`, or the
  schema's wire input with a table. Nothing new.
- **OpenAPI:** the schema's own conversion (`oneOf` or `anyOf`, as above),
  plus a **`discriminator: { propertyName }`** added by the writer when
  every member is an object with one required property, of the same name,
  whose schema is a `const` string, with the values distinct. No `mapping`
  for inline members (the spec reads the tag's value as the member); a
  `mapping` to each `$ref` for named components. Added for every body the
  writer emits, request and response, and for `variants()`' own `oneOf`
  when each variant's body has such a tag ([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09),
  decision 5). It is additive: a document gains a keyword, loses nothing.
- **Typed client:** the members' `const` tags are literal types already,
  so `if (r.data.kind === "team") r.data.name` narrows today; the generated
  zod and arktype modules gain a discriminated union when the document has
  a `discriminator` (zod's `z.discriminatedUnion`, cheaper to check than a
  plain union).
- **`variants()` under one status** (a body that differs by who asked, with
  its own headers) is the existing feature: a table may hold it, and
  `reply(200, body, { variant: "admin" })` names the variant, as
  `res.variant("admin")` does today. Typed: the body must be that variant's
  wire input.

```ts
type V = RoutesOf<typeof tagged>["GET /who/:kind"];
type _v1 = Expect<Equal<V["receive"][200], { kind: "user"; id: string } | { kind: "team"; name: string }>>;
const who = await client.get("/who/:kind", { params: { kind: "team" } });
if (who.ok && who.data.kind === "team") { type _v2 = Expect<Equal<typeof who.data.name, string>>; }
// @ts-expect-error a "user" member has no name
if (who.ok && who.data.kind === "user") who.data.name;
returns({ 200: variants({ admin: { content: { "application/json": AdminView } }, user: UserView }) },
  () => reply(200, adminView, { variant: "admin" }));
// @ts-expect-error the "user" variant's body is not an AdminView
returns({ 200: variants({ admin: { content: { "application/json": AdminView } }, user: UserView }) },
  () => reply(200, adminView, { variant: "user" }));
```

And a document test: the `discriminator` appears for tagged members, and
not for a union whose members share a tag value or lack one (the negative
control).

### 7.2 Several media types under one status

```ts
returns({ 200: { content: { "application/json": Report, "text/csv": z.string() } } }, (req) =>
  req.accepts(["json", "csv"]) === "csv"
    ? reply(200, toCsv(report), { type: "text/csv" })
    : report);
```

- **Choosing.** The handler negotiates with what exists: `req.accepts()`
  (Express's), and `res.format()` for a handler that responds itself. No
  return-value helper for negotiation is proposed ([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09),
  decision 7): one `req.accepts()` and one `reply(…, { type })` read as
  plainly, and a helper would be one more name.
- **`reply(status, body, { type })`** sets the media type before sending
  (`res.type(type)`), so `text/csv` with a string body is sent as text with
  that type, not `text/plain` (decision 2 is the default only). With a
  table, the type must be one the status declares, and the body that media
  type's wire input; a plain value is the table's `application/json`, else
  its only media type.
- **TypeScript:** the status's body type is the union across media types,
  the shape the client already uses. The `type` given to `reply()` is a
  literal, so the table check pairs each body with its own media type.
- **OpenAPI:** one `content` entry per media type, as today. Nothing new.
- **Typed client:** today a status's media types are one union, read by the
  arriving `Content-Type`. Proposed for a later PR (PR-R7, §11 decision 8): a
  call option `accept` typed as the route's declared media types, which
  sends `Accept` and narrows `data` to that media type's body
  (`client.get("/report", { accept: "text/csv" })` gives `data: string`).
  That needs the media types in the route map: the generator would write
  `responseMedia: { 200: { "application/json": Report; "text/csv": string } }`
  beside `responses`, and `RoutesOf` the same from a table.

```ts
returns({ 200: { content: { "application/json": Report, "text/csv": z.string() } } },
  () => reply(200, "a,b\n1,2", { type: "text/csv" }));
// @ts-expect-error text/csv's body is a string, not a Report
returns({ 200: { content: { "application/json": Report, "text/csv": z.string() } } },
  () => reply(200, report, { type: "text/csv" }));
// @ts-expect-error text/html is not declared for 200
returns({ 200: { content: { "application/json": Report } } }, () => reply(200, "<p>", { type: "text/html" }));
// PR-R7: the client narrows by `accept`.
const csv = await client.get("/report", { accept: "text/csv" });
if (csv.ok) { type _m1 = Expect<Equal<typeof csv.data, string>>; }
```

### 7.3 Typed response headers per status

```ts
returns({ 201: { headers: z.object({ location: z.string() }), content: { "application/json": User } },
          429: { headers: z.object({ "retry-after": z.string() }) } },
  async (req) => {
    if (await limited(req)) return reply(429, undefined, { headers: { "retry-after": "30" } });
    const user = await db.insert(req.body);
    return reply(201, user, { headers: { location: `/users/${user.id}` } });
  });
```

- **`reply(status, body, { headers })`** sets each header (`res.set`)
  before sending. With a table, `headers` must be the status's declared
  headers' wire input (a required header must be given); without one, the
  object's type is recorded on the `Reply`.
- **TypeScript:** `RoutesOf` gains a `responseHeaders` view,
  `{ 201: { location: string }; 429: { "retry-after": string } }`, by
  lower-case name, from the table or from the replies; @bunnery/client's
  `RouteEntry` already has a field of that name and shape, written by its
  generator.
- **OpenAPI:** the table's `headers` are documented as response headers
  today. A header given only to `reply()` without a table is not documented
  (types do not reach the document, as in §6.2).
- **Typed client: not today.** The client checks declared headers on
  arrival but exposes only `r.response.headers`, untyped. Proposed for
  PR-R7 (§11 decision 6): a result's `headers`, a plain object of the status's
  declared headers by lower-case name, typed by `responseHeaders`
  (`if (r.ok && r.status === 201) r.headers.location`).

```ts
type H = RoutesOf<typeof created>["POST /users"]["responseHeaders"];
type _h1 = Expect<Equal<H, { 201: { location: string }; 429: { "retry-after": string } }>>;
// @ts-expect-error 201 requires location
returns({ 201: { headers: z.object({ location: z.string() }) } }, () => reply(201, undefined, {}));
// @ts-expect-error retry-after is not declared for 201
returns({ 201: { headers: z.object({ location: z.string() }) } },
  () => reply(201, undefined, { headers: { location: "/u/1", "retry-after": "1" } }));
// PR-R7
const made = await client.post("/users", { body });
if (made.ok && made.status === 201) { type _h2 = Expect<Equal<typeof made.headers.location, string>>; }
```

### 7.4 Bodiless answers: 204, 304, HEAD and redirects

- **`reply(204)`, `reply(205)`, `reply(304)`** send the status with no body
  (§6.3). In a table the status is `null` (no body); `reply(204, body)` with
  a body is a compile error against a `null` entry, and with no table the
  type of `reply(204, x)` is refused for the statuses HTTP defines without a
  body (`204`, `205`, `304`, and `1xx`).
- **An automatic `304`** (a returned JSON body whose `ETag` the request
  already has: `res.json()` checks freshness as Express's `send` does) is
  not a returned status, and stays out of the types, as it is for
  `res.json()` today. A route that wants it typed declares `304: null`.
- **`HEAD`** answers the `GET` route's reply without its body, keeping the
  status, the type and the length, as §5 says; nothing to type.
- **Redirects.** `reply.redirect(location, status = 302)` returns a
  `Reply<S, undefined, { location: L }>` and, at run time, calls
  `res.redirect(status, location)`, so the body Express writes for a
  redirect (by `Accept`) and the `Location` encoding stay Express's. Typed:
  `S` is one of `301`, `302`, `303`, `307`, `308`; with a table, the
  status's `headers.location` schema checks `L` where it can (a template
  literal type against a literal location; any `string` otherwise, checked
  at run time by the gate). Documented as the status with its `Location`
  header when the table declares it. A new name ([§11](#11-decisions-on-the-later-questions-the-user-2026-12-09),
  decision 4).

```ts
// @ts-expect-error a 204 has no body
returns({ 204: null }, () => reply(204, { ok: true }));
// @ts-expect-error HTTP defines 304 without a body
returns(() => reply(304, "x"));
type R = RoutesOf<typeof moved>["GET /old"];
type _r1 = Expect<Equal<R["responseHeaders"], { 301: { location: string } }>>;
// @ts-expect-error 200 is not a redirect status
reply.redirect("/new", 200);
```

### 7.5 Streams and SSE

**Scoped out as features; typed only where they already are.** A returned
`ReadableStream` (or bytes, a `Blob`) is sent as it is (decision 4) and
typed as opaque bytes, which the client reads as a `Blob`. When the table
declares the status with a `chunks()` declaration, the existing NDJSON or
raw-stream typing applies (`AsyncIterable` on the client, `x-bun-chunks` in
the document), and the returned stream is checked against it as `res.send()`
would be. Server-sent events stay with `res.sse()`: an event stream is an
open response with its own lifecycle (heartbeats, `Last-Event-ID`, a
broadcast channel), not a value to return, and the SSE helpers'
`sse()` declarations already type it for `RoutesOf` and the client. A
returned value cannot open one, and a `reply()` to a status declared with
`sse()` is a compile error pointing at `res.sse()`.

## 8. Speed

The repository's rule: router speed stays the same or improves, and no speed
comparison runs without the user's yes.

- **The responding path is untouched.** The conversion sits where a layer
  has not finished: before `#park` for a synchronous return, and in
  `#resume`'s `settled` branch for a promise. A handler that responds, as
  every route does today, takes neither branch.
- **The marker is read there, not per layer.** No field is added to
  `MatchedLayerRecord`, so the matched-pipeline cache and its entries keep
  their shape.
- **`reply()` and its options** are read in the same branch: one
  `instanceof` there, nothing on the responding path. The tables of
  §6.5 and §7 install the response gate a validator's table installs, at
  the same cost.
- **A marked route is likely faster than one that responds later**: it
  sends before parking, so it never creates the pipeline's promise. To be
  measured, not claimed.
- **Measurement** (decision 11: approved for PR-R1):
  `benchmarks/router-guard.ts --roots base=<develop>,pr=<branch>` for the
  existing scenarios, plus one new scenario pair, `res.json(obj)` against
  `returns(() => obj)`, sync and async. A later PR that touches the same
  branch (PR-R3b's `reply()`) asks again before its own A/B.

## 9. Decisions (the user, 2026-12-09)

The user accepted every recommendation of the plan's first version, and
asked for multi-status typing ([§6.2](#62-several-statuses-what-a-plain-return-type-cannot-say)
to [§6.7](#67-type-test-sketches)) and response variants
([§7](#7-response-variants)).

1. **The shape:** the per-handler `returns(handler)` only, named `returns`.
   No router or adapter `returnValues` option, and no `defineRoutes()`
   option.
2. **A string** is sent as `text/plain; charset=utf-8` unless a type is
   set, not `text/html`.
3. **`null`** sends nothing, as `undefined` does: not a `204`, not the JSON
   `null`.
4. **Numbers and booleans** are sent as JSON; **bytes, `Blob` and
   `ReadableStream`** as they are.
5. **A returned `Error`** goes to the error handlers.
6. **A value returned after sending** (not `res`, not `undefined`) is
   ignored with one `warn` per route.
7. **A marked error handler** may return its answer.
8. **`next()` and a value together:** the value is dropped silently.
9. **`returns(schema, handler)`:** the first version asked "document only,
   or also check the value before sending?" without a recommendation, so it
   is not decided there; it was asked again, with one, and decided as §11's
   decision 1.
10. **@bunnery/nest** stays out: Nest sends its handlers' values itself, and
    with no router option there is nothing to pass through.
11. **Speed:** PR-R1 may run the router-guard A/B of §8.
12. **The hint** names `returns()` as the other fix once it exists (a
    reworded warning, listed in PR-R1's change report).

## 10. The PRs

| PR | What | Depends on |
|---|---|---|
| PR-R1 | `returns(handler)` and the runtime conversions of §4 and §5, in `packages/common/lib/returnValues.ts`; tests per row and per interaction (served and `fetch()`, `GET` and `HEAD`), each with a negative control; the hint names `returns()`; README section; the router-guard A/B (decision 11) | the hint, merged |
| ~~PR-R2~~ | the router and `defineRoutes()` options: dropped (decision 1) | |
| PR-R3 | one-status typing (§6.1): the phantom, `RoutesOf`, type tests, a typed-client test over a `defineRoutes()` registry | R1 |
| PR-R3b | multi-status (§6.2 to §6.7): `reply(status, body)` and `Reply` (runtime and types), the inferred status table in `RoutesOf`, returned errors' literal statuses (`ServeStaticError` made generic), `returns(table, handler)` with its response gate and its `returns(schema, handler)` shorthand, the compile errors with the overload spike, the type tests and runtime tests of §6.7, a client narrowing test | R3 |
| PR-R4 | OpenAPI for tables: `generateOpenApi` over `returns()` tables, a `bun-client generate` round trip compared with `RoutesOf` | R3b |
| PR-R6 | variants on the server (§7.1 to §7.5): `reply()`'s options (`type`, `headers`, `variant`), `reply.redirect`, bodiless statuses, `RoutesOf`'s `responseHeaders`, the `sse()` refusal; the OpenAPI `discriminator` (§11 decision 5) | R3b (R4 for the documents) |
| PR-R7 | variants in @bunnery/client (§11 decisions 6, 8): a result's typed `headers`; the `accept` call option and `responseMedia` in the generator and in `RoutesOf`; discriminated unions in the generated zod and arktype modules | R6 |
| PR-R5 | examples (`examples/common`), and what the site's guide should say, handed to the docs agent | R1 (each later PR adds its part) |

Each PR runs @bunnery/common's gate and @bunnery/nest's suite (to show Nest
unchanged), plus the Nest matrix's per-PR columns for R1. PR-R7 runs
@bunnery/client's gate, its consumer check, and @bunnery/ui's
`check:client` (the UIs' committed route maps are generated, so a generator
change regenerates them in the same PR).

## 11. Decisions on the later questions (the user, 2026-12-09)

The questions raised by §6.2 to §7. The user accepted every recommendation.

1. **`returns(table, handler)`'s run-time check** (the first version's
   question 9): a table always documents, and checks a sent body exactly as
   a validator's table does, under the router's `responseValidation`
   setting, with no new option.
2. **No general HTTP error class for handlers.** `reply(404, body)` is the
   typed way to answer with an error status; only `ServeStaticError` gains
   a literal status (§6.4), which adds no name.
3. **One table per route.** A validator's `responses` and a `returns()`
   table both declaring a status is a compile error, and a `ConfigError` at
   registration when the overlap is visible there.
4. **The names `reply`, `Reply` and `reply.redirect`**, exported from the
   package root; `Reply` as the class, so a test can check a handler's
   result with `instanceof`.
5. **The OpenAPI `discriminator`** for every body the writer emits, when
   every member carries a distinct `const` tag on one required property.
6. **@bunnery/client: a result's typed `headers`**, in PR-R7: a plain
   object of the status's declared headers, by lower-case name, beside
   `response`, which stays.
7. **No return-value helper for content negotiation**: `req.accepts()` and
   `reply(…, { type })` cover it.
8. **@bunnery/client: an `accept` call option** narrowing `data` to one
   media type's body, with `responseMedia` in the route map, in PR-R7.
