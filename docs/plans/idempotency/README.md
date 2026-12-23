# Idempotency keys and request ids

**Status: plan only, researched 2026-12-23. Nothing is built; the open
questions are the maintainer's.**

**Marks:**

- **[M]** measured here.
- **[V]** verified in a document or in source (link or path).
- **[U]** untested.

No probe was needed for this plan's core claims, which rest on source that
exists: @bunnery/cache's drivers and response capture. The capability checks
it uses are in the mTLS plan's evidence,
[`../mtls/evidence/10-misc.ts`](../mtls/evidence/10-misc.ts).

---

## 1. Summary

A client that times out on a `POST /payments` does not know whether the
payment happened. The `Idempotency-Key` header lets it send the same request
again safely: the server runs the operation once, stores its response, and
answers every retry with that response.

- **The standard:** the IETF draft (`draft-ietf-httpapi-idempotency-key-header-09`,
  21 November 2026, a Standards-Track working-group draft) [V].
- **Prior art:** Stripe, Adyen and PayPal [V].

The plan, in four parts:

1. **`idempotency(cache, options)`**, a middleware in **@bunnery/cache's
   `./http`**, beside `cacheResponse()` and `coalesceRequests()`.
   - It reuses what they already have: response capture through
     @bunnery/common's response transforms (`lib/http/capture.ts`), stream
     taps, the drivers' locks, and the cache's codecs and at-rest encryption.
   - It answers:
     - a first request by running the handler and storing the response;
     - a retry by replaying it (`Idempotent-Replayed: true`);
     - a reused key with a different request by **422**;
     - a duplicate arriving while the first still runs by **409** (or, opt-in,
       by waiting for it);
     - a required key that is missing by **400**.

     Every error is problem+json, as the draft asks.
2. **`BunIdempotencyInterceptor`** and an **`@Idempotent()`** decorator in
   @bunnery/nest's `./cache`.
   - The interceptor runs the same middleware after Nest's guards, so the
     scope can be the authenticated user, exactly as `BunCacheInterceptor`
     runs `cacheResponse()`.
3. **@bunnery/client** sends the key itself.
   - An `idempotency` option generates one key per **call** (not per
     attempt), sends it on every attempt, and makes `POST`/`PATCH` retryable
     when a key is attached.
   - Routes whose OpenAPI declares the header are marked by
     `bun-client generate`.
4. **A request id** in @bunnery/common: `requestId()`, a small middleware
   that reads or makes an id per request, puts it on the response, and binds
   it into the request's logger.
   - It is separate from the idempotency key: a request id names one
     **attempt**, an idempotency key names one **operation**.
   - The two are often confused, and Stripe sends both.

---

## 2. What exists today

### 2.1 Idempotency

Nothing in `packages/*/lib` reads `Idempotency-Key` (grep, 2026-12-23). The
word appears only in internal senses: drivers' `connect()` is idempotent,
jobs' dedup ids.

### 2.2 @bunnery/cache's building blocks

| What | Where | Use here |
|---|---|---|
| Driver locks: `acquireLock(ns, key, owner, ttlMs)`, `releaseLock(ns, key, owner)`; `capabilities.lock` | `packages/cache/lib/core/types.ts:289-296`, `:61` | The claim on a key, across processes. A re-acquire by the same owner **refreshes** the TTL (memory `drivers/memory.ts:569-583`; Redis `ACQUIRE_LOCK`, `drivers/redis.ts:595-603`), so a long handler can keep its claim alive. |
| Which drivers lock | `lock: true`: memory (one process), file, SQLite, Postgres, MySQL/MariaDB, MongoDB, Redis, Azure, Cloudflare D1, S3 with conditional writes; `lock: false`: Cloudflare KV; `redundant()` only on its primary (`drivers/*.ts`, grep `lock:`) | KV refused; memory warned outside one process (§4.6). |
| Locks reachable only through `getOrSet` | `core/cache.ts:1836-1944`; the public `Cache` has no lock or set-if-absent method (`core/types.ts:1055-1200`) | The middleware needs a seam into the driver's lock: Q3. |
| Response capture | `lib/http/capture.ts`: `snapshotHeaders`, `captureBody` (a transform registered `first: true` sees the body before compression), `maskConditional`, `answerConditional`, `withHeader` | Capture what the handler sent, before compression; replay through `res.send` so compression and 304s still apply. |
| Stream handling | `cacheResponse()`'s `streams: "skip" \| { buffer: maxBytes }` (`lib/http/cacheResponse.ts:280-290`, `:636-650`): copies a stream as it is sent without delaying its first byte; never `text/event-stream` | The same option, same meaning. |
| In-process coalescing | `lib/http/coalesce.ts` (`coalesceRequests`, a follower waits for the leader, `wait` default 10 s) | The model for the opt-in "wait" mode, but across processes. |
| Nest bridge | `packages/nest/lib/cache/interceptor.ts` (`BunCacheInterceptor` runs the public `cacheResponse()` inside Nest's pipeline, after guards) | Copied for idempotency. |

### 2.3 Request ids

@bunnery/common generates no request id, and reads no `X-Request-Id` (grep).
@bunnery/security's control plane reads one for its audit log
(`packages/security/lib/control/caller.ts:167`:
`req.request.headers.get("x-request-id") ?? randomUUID()`), which accepts any
client value unchecked. The OpenTelemetry plan
(`docs/plans/opentelemetry/README.md:154`, `:208-218`, `:439`) carries W3C
`traceparent`, which is a trace id, not a request id; the two should agree
where both exist (§4.8).

### 2.4 @bunnery/client

- **Retries** (`packages/client/lib/types.ts:793-810`, `client.ts:567-640`):
  - default methods are `GET, HEAD, OPTIONS, PUT, DELETE`;
  - a call's body is encoded once for all attempts;
  - each attempt is a fresh `Request` through the headers, auth and
    middleware;
  - a `ReadableStream` body is never retried.
- **Middleware** (`types.ts:783-791`): runs **once per attempt**, so a
  middleware cannot simply make a key on each call without seeing the same
  key on attempt 2. It sees `ctx.attempt`, but has no per-call slot.

---

## 3. Research

### 3.1 The IETF draft [V]

https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/
(version 09, 2026-11-21, expires 2027-05-25; "I-D Exists", not yet an RFC).

- **Syntax:** `Idempotency-Key` is an RFC 9651 Item Structured Field; "Its
  value MUST be a String", which means a **quoted** string
  (`Idempotency-Key: "8e03978e-40d5-43e8-bc93-6894a57f9324"`).
  - Stripe and Adyen take bare tokens (`Idempotency-Key: KG5LxwFBepaKHyUD`).
  - So a server should accept both (Q5).
- **Keys:** "MUST be unique and MUST NOT be reused with another request with
  a different request payload". A UUID is recommended.
- **Fingerprint:** optional. A mismatch fails the request. Without one, a
  reused key counts as a duplicate.
- **Expiry:** the resource MAY expire keys, and SHOULD publish the policy.
- **Methods:** aimed at `POST` and `PATCH`; it does not forbid others.
- **Errors (all SHOULD, problem+json, with a link to documentation):**
  - **400** — key missing where required;
  - **422** — key reused with a different payload;
  - **409** — a retry while the original is still being processed.
- **Clients** MUST correct a failed request before retrying, except after a
  409.
- **No response header is defined.**

### 3.2 Prior art in payment APIs [V]

| | Stripe | Adyen | PayPal |
|---|---|---|---|
| Header | `Idempotency-Key` | `idempotency-key` | `PayPal-Request-Id` |
| Key length | ≤ 255 | ≤ 64 | per API |
| Kept for | ≥ 24 h | 7–14 days | per API |
| Methods | `POST` only ("no effect" on GET/DELETE) | `POST` only | `POST` |
| What a retry gets | the **saved** status and body, **500s included**, once execution began | the first response | the **current** state of the operation, not the original response |
| Not saved | requests that failed validation or conflicted with a concurrent one, "because no API endpoint initiates the execution" | transient errors (`transient-error: true`) | — |
| Different parameters | error | not documented | not documented |
| Concurrent | conflict (409) | 422 or 409, code 704 | "might fail the second" |
| Replay marker | `Idempotent-Replayed: true` | the key echoed | — |

Sources:

- https://docs.stripe.com/api/idempotent_requests
- https://docs.adyen.com/development-resources/api-idempotency/
- https://developer.paypal.com/api/rest/reference/idempotency/

Two design points come from this table:

- **Store errors or not.** Stripe stores 500s because the operation may have
  half-happened. Most libraries store only 2xx so the client can recover.
  Both are defensible; it is a policy option (Q6).
- **Execution began.** Stripe's line, "saved only after execution began",
  maps naturally onto a middleware: whatever is answered **before** the
  handler runs (validation, auth, a 409) is never stored. The middleware
  sits immediately before the handler, so "the handler ran" is what it sees.

### 3.3 Libraries and their pitfalls [V]

- **`hono-idempotency`** (an author's write-up:
  https://dev.to/paveg/stop-double-charging-users-idempotency-middleware-for-hono-2p9o):
  - options `store`, `required`, `maxKeyLength` (256);
  - 409 in flight, 422 on fingerprint mismatch;
  - the fingerprint is SHA-256 of method, path and body;
  - only 2xx stored, the key deleted on other statuses;
  - `Idempotency-Replayed: true`.

  The pitfalls it names, all adopted here:
  - **never replay `Set-Cookie`** (one user's session to another);
  - **encode the key** before building a storage key, since `:` in a client
    key could otherwise collide with another route's or tenant's;
  - an eventually consistent store (Cloudflare KV) cannot lock;
  - a memory store is single-instance only;
  - server-made keys cannot tell a retry from a new request, so the client
    must send them.
- **`@node-idempotency/*`** (core, express, fastify, nestjs;
  https://github.com/mahendraHegde/node-idempotency):
  - a core with `onRequest` / `onResponse` and pluggable storage, NestJS as
    an interceptor;
  - claims to be "race-condition free" without documenting how.
- **`@idempot/*`** (express, fastify, hono; implements draft 07): a required
  `store`, and a `headerName`.
- **`express-idempotency`**, **`express-idempotency-middleware`** (returns
  **409** on a mismatched payload, where the draft says 422).
- **AWS Lambda Powertools idempotency**
  (https://docs.powertools.aws.dev/lambda/typescript/latest/utilities/idempotency/)
  [V from memory, re-check]:
  - an `INPROGRESS` record whose expiry follows the function's remaining
    time;
  - `payloadValidationJmesPath` for the fingerprint;
  - a "throw on in-progress" error;
  - not caching some outcomes.
- **Brandur Leach, "Implementing Stripe-like Idempotency Keys in Postgres"**
  (https://brandur.org/idempotency-keys) [V from memory]: the hard part is
  side effects outside the database, which a stored response cannot undo.
  Recovery points split an operation into atomic phases. **Out of scope** for
  a middleware: what it can promise is "the handler runs once per key while
  the record lives", not "the operation is atomic".

Pitfalls collected for the design:

1. **Check-then-run races:** two processes both see "no record" and both
   run. The claim must be atomic (a lock), and the record re-read after
   taking it.
2. **A claim that expires while the handler still runs** lets a duplicate
   in. It must be renewed while the handler runs, and its TTL is never
   shorter than the handler's own timeout.
3. **A crash between running and storing** leaves a claim and no record.
   The claim must expire so a retry can run. This means a retry after a
   crash may run twice; a stored-record design cannot avoid that, and the
   docs must say so.
4. **Cross-user replay:** the key space must be scoped to the caller (user,
   tenant, API key), or user B's retry with user A's key gets A's response.
5. **Replaying per-response secrets**: `Set-Cookie`, a one-time token in a
   header. Drop `Set-Cookie`; let the app list more.
6. **Different payload, same key**: 422, but only if the fingerprint covers
   what matters. The default should cover the method, the path, the query
   and the body bytes.
7. **Responses that cannot be stored** (a stream too large, an SSE): a retry
   must not re-run the operation silently.
8. **Compression, ETags and encryption:** store what the handler produced,
   before transforms (compression, @bunnery/encryption's sealing), and
   replay through them.

### 3.4 Request ids [V]

- **Hono `requestId()`:** `X-Request-Id`, the incoming value believed (any
  characters), `limitLength` 255, `crypto.randomUUID()`, `c.get("requestId")`.
  https://hono.dev/docs/middleware/builtin/request-id
- **Fastify:** `requestIdHeader` **`false` by default in v5** ("No validation
  is performed on requestIdHeader"); `genReqId` default `req-<counter>`;
  `request.id`; `requestIdLogLabel` `reqId`.
  https://fastify.dev/docs/latest/Reference/Server/
- **Express, NestJS:** none built in.

So the incoming header is untrusted by default in Fastify, believed in Hono.
A request id from a client can inject text into logs, or collide on purpose.

---

## 4. Proposed design

Every public name is a proposal (§10).

### 4.1 The server middleware

```ts
import { createCache, redisDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";

const cache = createCache({ driver: redisDriver({ url }), encrypt: { keys } }); // responses can hold personal data: encrypt at rest
const once = idempotency(cache, {
  scope: (req) => req.user?.id,        // required: whose key space; undefined → answered as unauthenticated (Q4)
  ttl: 24 * 60 * 60_000,               // how long a stored response is replayed. Default 24 h (Stripe's)
  required: true,                      // missing key → 400. Default false: no key, no idempotency
});

router.post("/payments", once, validate({ body: Payment }), async (req, res) => {
  res.status(201).json(await payments.create(req.body));
});
```

**Options** (read once, when the middleware is built; each checked, with
`ConfigError` on a bad value):

| Option | Default | Meaning |
|---|---|---|
| `scope` | **required** (Q4) | `(req) => string \| undefined`: the caller's key space. `"global"` to opt out, with a warning. |
| `header` | `"idempotency-key"` | The request header. |
| `methods` | `["POST", "PATCH"]` | Others pass through untouched. `PUT`/`DELETE` may be added. |
| `required` | `false` | `true`: a missing key on a listed method is 400. |
| `maxKeyLength` | `255` | Longer is 400. |
| `ttl` | 24 h | A stored response's life. |
| `inFlight` | `"conflict"` | `"conflict"` → 409 with `Retry-After: 1`; `{ wait: ms }` → wait for the first to finish, then replay (§4.3). |
| `lockTtl` | 30 s | The claim's life without renewal; renewed every third of it while the handler runs. |
| `fingerprint` | method + path + query + content-type + body SHA-256 | `(req) => string \| Promise<string>`, or `false` (no 422 check, the draft's "without fingerprints"). |
| `store` | statuses `< 500` except 408, 409, 425, 429 | `(status) => boolean`: which completed responses are kept (Q6). Not kept → the claim is released and the key can be retried. |
| `streams` | `"refuse"` | `"refuse"` \| `{ buffer: maxBytes }`; see §4.4. |
| `maxBodyBytes` | the cache's `maxEntryBytes` | A larger buffered response is treated like an unstorable stream. |
| `replayHeaders` | all but `set-cookie`, `date`, `age`, `x-request-id`, and hop-by-hop | `{ omit: [...] }` to drop more. |
| `replayedHeader` | `"idempotent-replayed"` (Stripe's) | `false` to send none (Q7). |

### 4.2 The flow

```
key = header value (parsed: sf-string or bare token; length; printable ASCII)
scopeKey = encode(scope(req)) + "\0" + encode(key)          // no delimiter collisions
fp = fingerprint(req)                                        // body read once: await req.ready(); hashed natively

record = get(scopeKey)
  done      → fp matches? replay : 422
  pending   → fp matches? (inFlight: 409 | wait) : 422
  none      → claim = acquireLock(scopeKey, owner, lockTtl)
                lost → record = get(scopeKey) → as above (done/pending), else 409
                won  → record = get(scopeKey)                // re-read: the winner before us may have finished
                         done → release; replay or 422
                       set(scopeKey, { state: "pending", fp }, lockTtl)
                       run the handler (renew the claim every lockTtl/3)
                       capture the response (transform, first: true)
                       storable? set(scopeKey, { state: "done", fp, status, headers, body }, ttl)
                                 : delete(scopeKey)          // a retry may run again
                       release(claim)
```

- **One record key, two states.** The pending record carries the
  fingerprint, so a duplicate with a different payload gets 422 even while
  the first is still running (the draft's order: a mismatch is always a
  client error).
  - The lock alone cannot carry it: drivers have no "read the lock's owner"
    call.
- **Renewal** is a re-acquire by the same owner, which refreshes the TTL on
  every driver read so far (§2.2). That is to be confirmed by a conformance
  test for every `lock: true` driver, since nothing in the driver contract
  says so (Q3).
- **A crashed holder:** the claim and the pending record both expire after
  `lockTtl`, and the next retry runs (pitfall 3, documented).
- **"Execution began"** (Stripe's line): anything answered before the
  middleware's `next()` is never stored, so a 401 from an earlier guard, or
  a 400 from an earlier validator, is not part of it. Validation placed
  **after** the middleware is part of it, and stored by the `store` policy
  (`400` is `< 500`). The docs show the recommended order: auth, then
  `idempotency`, then validation and the handler. Whether validation should
  come before it is Q6.

### 4.3 Waiting instead of 409 (opt-in)

`inFlight: { wait: 10_000 }` polls the record (the cache's lock-wait shape:
every 50 ms, `core/types.ts:905-916`) until `done` or the wait passes, then
replays or answers 409.

- Within one process it can wait on an in-memory deferred instead of
  polling, as `coalesceRequests()` does. A bus message, where the driver has
  one, would wake waiters in other processes.
- This polls with live sockets held, so it is not the default.

### 4.4 Streams and large responses

Same building blocks as `cacheResponse()`:

- **`streams: { buffer: maxBytes }`**: the stream is tapped as it is sent,
  with no delay to its first byte, and stored when it ends within
  `maxBytes`. `text/event-stream` is never stored.
- **`streams: "refuse"` (proposed default)**: a stream the handler started
  cannot be stored, so the record becomes `{ state: "done", replayable: false, fp, status }`.
  A retry gets **409 problem `idempotency/unreplayable`**: "this key's
  operation completed, its response cannot be replayed; use a new key or
  look up the result". It never re-runs.

  Alternatives (Q8):
  - re-run it, which is unsafe;
  - store the status and headers only and answer them with an empty body,
    which is misleading;
  - refuse at the first byte, which is impossible: the handler has already
    run.
- A buffered response over `maxBodyBytes` is the same as a refused stream.

### 4.5 Replay

- **Through `res.send`:** status, the kept headers, the bytes. So
  compression, `ETag`/304 (with `answerConditional`) and @bunnery/encryption's
  sealing apply to the replay as to the original, with fresh keys and nonces.
- `Idempotent-Replayed: true` (Q7), and the original's `Date` is not
  replayed.
- **Captured before** compression and encryption, using a transform
  registered `first: true`, as `captureBody` does.
  - @bunnery/encryption's `./http` also registers
    `first: true, errors: true` (`CLAUDE.md`, @bunnery/encryption). Which of
    two `first: true` transforms runs first decides whether the plaintext or
    the ciphertext is captured.
  - This must be tested with an encrypted route, and documented: "mount
    `idempotency` inside `encryptedRoute`" [U], §11.

### 4.6 Stores

- **Refused** (`ConfigError` at build time) on a driver with
  `capabilities.lock === false` (Cloudflare KV, `redundant()` off its
  primary). The alternative is `unsafeStore: true` for tests (Q3).
- **Warned** once on a driver with `capabilities.multiProcess === false`
  (memory) outside tests: "one process only".
- Records go through the cache: its namespace (`idempotency` by default),
  codec, compression and **encryption at rest**. The docs recommend
  `encrypt`, since stored responses may hold personal data.

### 4.7 Documentation (OpenAPI)

Like @bunnery/encryption's `x-bunnery-encryption` mark, the middleware puts a
symbol on the route that @bunnery/common's `listRoutes()` reads. The generated
OpenAPI then gets:

- the `Idempotency-Key` header parameter (required or not);
- the 400/409/422 problem responses;
- an `x-bunnery-idempotency` extension.

`bun-client generate` carries it into the route manifest, so the client
knows which routes take a key (§4.9). Whether to add the extension at all is
Q9.

### 4.8 Request ids, in @bunnery/common

```ts
import { requestId } from "@bunnery/common";

app.use(requestId());                       // defaults below
app.get("/x", (req, res) => { req.log.info("hi"); res.send(req.id); });
```

| Option | Default | Meaning |
|---|---|---|
| `header` | `"x-request-id"` | Read and echoed on the response. |
| `trust` | `"proxy"` | When to believe an incoming id. `"proxy"`: only from a peer the adapter's `trustProxy` trusts. `true`: always. `false`: never. A believed id must also be 1–128 characters of `[A-Za-z0-9._:-]`; otherwise a fresh one is made. |
| `generate` | `Bun.randomUUIDv7()` | Time-ordered, so ids sort in logs; native ([`../mtls/evidence/10-misc.out`](../mtls/evidence/10-misc.out)). |
| `log` | `true` | `req.log` is the adapter's logger's `child({ requestId })`, made lazily on first access. |

- The default for `trust` is stricter than Hono's (which believes anyone) and
  looser than Fastify's (which ignores the header). Q10.
- **Where it lives:** `req.id` and `req.log` are new `BunRequest` members
  (Q10). The alternative is `requestIdOf(req)` / `loggerOf(req)` functions,
  as §4.2 of the [mTLS plan](../mtls/README.md) proposes for certificates, which leave
  `BunRequest` unchanged.
- **Together with OpenTelemetry:** when a trace is active, the request id is
  not replaced by the trace id. Both are logged, since a trace id names a
  whole trace across services and a request id one hop. The OpenTelemetry
  plan may choose to make `generate` default to the trace id; that is its
  decision.
- @bunnery/security's audit context (`control/caller.ts:167`) then reads
  `req.id` instead of the raw header. That closes the unchecked client value
  it logs today (a small fix, in scope when this lands).

### 4.9 The client side (@bunnery/client)

```ts
const api = createClient<Routes>({
  baseUrl,
  retry: { attempts: 3 },
  idempotency: true,                  // routes the manifest marks get a key; or "all-unsafe" for every POST/PATCH; or false
});
await api.post("/payments", { body });                         // one key, reused on each attempt
await api.post("/payments", { body, idempotencyKey: orderId }); // the caller's own key (a stable business id)
```

- **The key is made once per call**, in the request builder **before** the
  retry loop (`client.ts:567`), with `crypto.randomUUID()` (browser-safe, no
  import). It is the same `Idempotency-Key` on every attempt.
  - A middleware cannot do this today (§2.4). Alternatively, give middleware
    a per-call `ctx.call` slot, which is more general (Q11).
- **A call with a key is retryable** even for `POST`/`PATCH`: the default
  retry methods stay as they are, and a keyed call is added. Its retry rules:
  - **409** from the idempotency layer is retried with backoff and
    `Retry-After` (the draft: retry after a 409 without changes);
  - **422** and **400** are never retried;
  - `idempotency/unreplayable` is never retried.
- **Errors:** `HttpError` with the problem's `code`, typed per route through
  the manifest.
- **The header is sent quoted or bare** (Q5); bare by default, which is what
  servers in the wild accept.
- **GraphQL mutations** (`createGraphQLClient().mutate`) are never retried
  today. With `idempotency`, a mutation call could carry a key and be
  retried, if the server honours it. Opt-in per call.

### 4.10 Nest (@bunnery/nest/cache)

```ts
@Post("payments")
@Idempotent({ scope: (req) => req.user.id, required: true })
@UseInterceptors(BunIdempotencyInterceptor)
create(@Body() dto: CreatePaymentDto) { … }
```

`BunIdempotencyInterceptor` calls `idempotency(cache, options)` with the
route's `BunRequest`/`BunResponse` after Nest's guards: one implementation,
as `BunCacheInterceptor` does with `cacheResponse()`
(`packages/nest/lib/cache/interceptor.ts:1-30`).

- A replay answers on the response and returns `of(undefined)`.
- A first run returns `next.handle()`, and the capture happens in the
  response transform.
- Exception filters' answers are captured too, then kept or not by `store`.

---

## 5. Which package, and why

| Part | Proposed home | Why | Alternatives |
|---|---|---|---|
| `idempotency()` | **@bunnery/cache `./http`** | Its storage is a cache with locks, TTL and encryption. Its capture and replay code exists there. Its Nest bridge has a template. Apps already pass a `Cache`. | @bunnery/common with a store interface of its own, which would be a second storage abstraction. A new `@bunnery/idempotency`, which would mostly re-export @bunnery/cache. Q1. |
| Lock seam (claim, renew, release) | @bunnery/cache core: internal to `./http`, or a public `cache.lock()` | §2.2: only `getOrSet` reaches locks today. | Q3. |
| `requestId()` | **@bunnery/common** | Middleware, logger, trust-proxy are all there. | — |
| Client key | **@bunnery/client** | Owns retries. | — |
| Nest | **@bunnery/nest `./cache`** | Where the cache interceptor lives. | — |
| OpenAPI mark | @bunnery/common docs + `bun-client generate` | As encryption's. | Q9. |

---

## 6. PR breakdown

1. **PR-R1: `requestId()`** (@bunnery/common).
   - `req.id` / `req.log` (or the functions, Q10).
   - @bunnery/security's audit context switched to it.
   - Independent of the rest; can land first.
2. **PR-I1: the lock seam** (@bunnery/cache).
   - Claim, renew and release reachable from `./http`.
   - A driver conformance case: "a re-acquire by the owner refreshes the
     TTL; another owner is refused until it ends", on every `lock: true`
     driver (memory, file, SQLite, and the server drivers on their
     `BUN_CACHE_TEST_*_URL`s).
3. **PR-I2: `idempotency()`, buffered responses.**
   - Keys, scope, fingerprint, claim, pending/done records, replay, 400, 409
     and 422 problems, `store`, `replayHeaders`, `Set-Cookie` dropped.
   - Refuses lock-less drivers.
4. **PR-I3: streams and waiting.** `streams`, `maxBodyBytes`, `unreplayable`,
   `inFlight: { wait }`.
5. **PR-I4: the OpenAPI mark** and its manifest carry-through.
6. **PR-I5: Nest.** `BunIdempotencyInterceptor`, `@Idempotent()`.
7. **PR-I6: the client.** `idempotency`, `idempotencyKey`, keyed retries, 409
   handling; `bun-client generate` reading the mark.
8. **Docs and examples land with each PR** (§8).

---

## 7. Tests (with negative controls)

- **First, retry, replay:**
  - The handler counts its runs.
  - Two sequential identical requests: one run, two identical answers; the
    second has `Idempotent-Replayed: true` and no `Set-Cookie`.
  - *Negative control:* with the middleware removed, two runs.
- **Mismatch:**
  - same key with another body, another path, another query, or another
    method → 422;
  - with `fingerprint: false` → replay;
  - while the first is pending → 422 (not 409).
- **Concurrency:**
  - 20 concurrent identical requests: one run, 19 × 409 (`conflict`) or 20 ×
    the same answer (`wait`).
  - On a server driver, across **two processes** (a child `bun` process
    against the same Redis or Postgres): one run in total.
  - *Negative control:* the same test with the post-claim re-read removed
    (a test-only hook) shows two runs under a forced interleaving, proving
    the test can see the race.
- **Renewal:**
  - `lockTtl: 300` and a handler taking 1 s: a duplicate at 600 ms still
    gets 409.
  - *Negative control:* renewal disabled → the duplicate runs.
- **Crash:**
  - a handler that never answers, with its process killed: after `lockTtl`
    the retry runs.
  - a thrown handler (the error handler answers 500): not stored under the
    default `store`, the claim is released, and the retry runs.
- **Scope:**
  - users A and B with the same key → two runs, each their own answer.
  - *Negative control:* `scope: "global"` → B gets A's answer, which the
    test asserts, to show why the default refuses it.
- **Keys:**
  - quoted sf-string and bare forms both accepted;
  - empty, over-long and control-character keys → 400;
  - a key containing the scope separator cannot reach another scope (the
    encoding test).
- **Methods:** a `GET` with a key passes through and stores nothing.
- **`required`:** a missing key → 400 problem with a `Link`/`type` to the
  docs.
- **Streams:**
  - `"refuse"`: a streamed answer, then a retry → 409 `unreplayable` and no
    second run;
  - `{ buffer }`: a replay with the same bytes;
  - SSE never stored.
- **Transforms:**
  - compression on: the stored bytes are uncompressed, and a replay to a
    client without `Accept-Encoding` is plain;
  - ETag: a retry with `If-None-Match` → 304;
  - encrypted route: the replay is sealed afresh and decrypts to the
    original plaintext.
- **Drivers:**
  - KV → `ConfigError`;
  - memory → one warning;
  - every `lock: true` driver runs the core cases (the kit pattern of
    `__tests__/drivers/`).
- **Nest:**
  - guard → interceptor ordering: scope from `req.user` set by a guard;
  - an exception filter's 422 from the handler is stored; Nest's own 409
    from the middleware is not.
- **Client:**
  - one key across three attempts (a server recording headers);
  - a keyed `POST` is retried on 503 and on a network failure, and an
    unkeyed one is not (the control);
  - 409 retried, 422 not;
  - the caller's own `idempotencyKey` used as given.
- **`requestId()`:**
  - made when absent;
  - believed only from a trusted proxy;
  - a hostile value (newlines, 4 KB) replaced;
  - echoed on the response, including error answers;
  - `req.log`'s events carry it;
  - *negative control:* `trust: true` believes the hostile-but-valid value
    from anyone.
- **Messages:** every new message through `messages.test.ts` (no plan
  citations), for @bunnery/cache, @bunnery/common and @bunnery/client.

---

## 8. Docs to update

- **@bunnery/cache README:** `## Idempotency keys` in the `./http` part,
  covering:
  - the flow, the statuses, `scope`;
  - what it cannot promise: a crash between the work and the store means a
    retry may run it again; side effects outside the response, which belong
    to the app (the outbox pattern, recovery points);
  - drivers that cannot lock.
- **@bunnery/common README:** `requestId()`; `req.id`/`req.log`.
- **@bunnery/client README:** `idempotency`, `idempotencyKey`, how keyed
  retries differ.
- **@bunnery/nest README:** `@Idempotent()`, the interceptor.
- **Site:**
  - a guide `content/cache/idempotency.mdx`, whose files live in
    `examples/docs/cache/idempotency/` (a payment-shaped route, a retrying
    client, the 409/422 cases);
  - the client and common reference pages follow their READMEs.
- **Skill:** `bun scripts/build-skill.ts`, plus Pitfalls:
  - scope is required;
  - mount order (auth, idempotency, validation);
  - memory is one process;
  - no KV;
  - `Set-Cookie` is never replayed.
- **examples:** `examples/cache/` (the middleware on memory and on one
  server driver), `examples/client/` (keyed retries), `examples/nest/`.

---

## 9. JIT and AOT

- **Setup:**
  - every option read and checked once;
  - header names lower-cased;
  - the `store` policy turned into a 600-entry `Uint8Array` lookup by status
    when given as a list;
  - the `replayHeaders` omit-set built once;
  - no regular expression built per request: key validation is a char-code
    loop.
- **Per request, the common case** (a method not listed, or no key): one
  method compare, one header read, `next()`. No allocation.
- **Per keyed request:**
  - the fingerprint hashed natively (`new Bun.CryptoHasher("sha256")` or
    `node:crypto`'s `createHash`) over the body bytes already read: one
    pass, no JSON re-stringify, no canonicalisation by default;
  - the storage key by string concatenation;
  - the record one fixed shape `{ v, state, fp, status, headers, body, replayable }`,
    with every field present.
- **Renewal timer:** one `setInterval` per in-flight keyed request, cleared
  in `finally`. No per-tick allocation beyond the driver call.
- **Replay:** the stored `Uint8Array` handed to `res.send` as is. No copy;
  no `jsonClone`.
- **Client:** one `randomUUID()` per keyed call; no work for unkeyed calls.
- **Check:** `bun check --aot --explain` on a driver program (a router with
  `idempotency()` on the memory driver, one request at the top level).
  `@bunnery/cache/http` is already a request entry in
  `scripts/aot-explain.ts`; re-record it. `requestId()` falls under
  @bunnery/common's root. Any JIT-against-compiled timing needs the
  maintainer's yes.

---

## 10. Open questions for the maintainer

1. **Home:** `idempotency()` in @bunnery/cache's `./http` (proposed), in
   @bunnery/common with its own store interface, or a new package?
2. **Name:** `idempotency()` (proposed), `idempotent()`, or
   `idempotencyKeys()`. Then `BunIdempotencyInterceptor`, `@Idempotent()`.
   On the client: `idempotency` and `idempotencyKey`.
3. **The lock seam:**
   - Keep it internal to @bunnery/cache (proposed), or expose a public
     `cache.lock(key, { ttl })` / `cache.add(key, value)` (set-if-absent)
     that apps can use too?
   - Make "an owner's re-acquire refreshes the TTL" part of the driver
     contract, with a conformance case?
   - Refuse lock-less drivers outright, or allow `unsafeStore: true`?
4. **`scope`:**
   - Required (proposed: refusing to build without it, and `"global"` as an
     explicit opt-out with a warning), or a default?
   - Candidate defaults: none; a hash of the `Authorization` header; the
     @bunnery/auth session's user id when present.
   - And what a request with `scope(req) === undefined` gets: 401, or pass
     through without idempotency?
5. **Key syntax:** accept both the draft's quoted sf-string and the bare
   tokens Stripe and Adyen take (proposed)? Which does the client send:
   bare (proposed) or quoted?
6. **What is stored:**
   - Proposed: every completed status below 500 except 408, 409, 425 and 429;
     5xx released for retry.
   - Stripe stores 5xx; the libraries store only 2xx.
   - And should the docs recommend validation before or after the middleware?
     Before means invalid requests are never stored.
7. **The replay header:** `Idempotent-Replayed: true` (Stripe's, proposed),
   `Idempotency-Replayed` (the Hono library's), or none, since the draft
   defines none? Also: echo the key on the response (Adyen)?
8. **An unreplayable completed response** (a stream, an oversized body): 409
   `unreplayable` (proposed), or another answer?
9. **The OpenAPI mark:** add the header parameter, the 400/409/422
   responses and `x-bunnery-idempotency` to generated documents (proposed)?
10. **Request ids:**
    - `req.id` and `req.log` on `BunRequest` (new members) or functions?
    - The trust default: `"proxy"` (proposed), Hono's "always", or
      Fastify's "never"?
    - The generator (`Bun.randomUUIDv7()`, proposed) and the header name
      (`x-request-id`)?
    - Should @bunnery/client send a request id per attempt by default?
11. **Client mechanism:** a built-in `idempotency` option (proposed), or a
    general per-call slot for middleware (`ctx.call`) that would let a
    middleware do it?
12. **Problem `type` URIs and `code`s:**
    - the codes `idempotency-key-missing`, `idempotency-key-invalid`,
      `idempotency-key-reused` (422), `idempotency-key-in-flight` (409) and
      `idempotency-response-unreplayable` (409);
    - and whether `type` points at the site's guide (the draft asks for a
      documentation link).

---

## 11. Risks

- **The guarantee is narrower than the name.** "Once per key while the
  record lives", not exactly once.
  - A crash between the work and the store reruns it.
  - Side effects outside the response are not covered.
  - Mitigation: say so on the first screen of the docs, and point at
    transactional outboxes for the rest.
- **Lock renewal depends on every driver refreshing an owner's re-acquire.**
  Two read correctly; the rest are untested until the conformance case
  (PR-I1).
- **Cross-user replay** if `scope` is wrong.
  - Mitigation: required `scope`, and the fingerprint as a second line. A
    proposed default fingerprint that includes a hash of `Authorization`
    makes a cross-user reuse a 422, not a leak (Q4).
- **Encryption ordering** (§4.5): two `first: true` transforms. Must be
  settled with a test before claiming support.
- **Memory pressure:** buffered responses up to `maxBodyBytes` are held per
  in-flight keyed request, and the `wait` mode holds sockets. Both are
  bounded, and the bounds documented.
- **Draft churn:** version 09; an RFC may still change statuses or add a
  response header. Keep statuses in one table so a change is one edit.

---

## 12. Sources

- IETF draft: https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/
- Stripe: https://docs.stripe.com/api/idempotent_requests
- Adyen: https://docs.adyen.com/development-resources/api-idempotency/
- PayPal: https://developer.paypal.com/api/rest/reference/idempotency/
- hono-idempotency write-up: https://dev.to/paveg/stop-double-charging-users-idempotency-middleware-for-hono-2p9o
- @node-idempotency: https://github.com/mahendraHegde/node-idempotency
- AWS Lambda Powertools idempotency: https://docs.powertools.aws.dev/lambda/typescript/latest/utilities/idempotency/
- Brandur Leach, Stripe-like idempotency keys in Postgres: https://brandur.org/idempotency-keys
- Hono request id: https://hono.dev/docs/middleware/builtin/request-id
- Fastify server options: https://fastify.dev/docs/latest/Reference/Server/
- RFC 9457 (problem details), RFC 9651 (structured fields): https://www.rfc-editor.org/rfc/rfc9457, https://www.rfc-editor.org/rfc/rfc9651
- Repository: `packages/cache/lib/core/types.ts`, `drivers/memory.ts`,
  `drivers/redis.ts`, `lib/http/{capture,coalesce,cacheResponse}.ts`,
  `packages/client/lib/{types,client,retry}.ts`,
  `packages/nest/lib/cache/interceptor.ts`,
  `packages/security/lib/control/caller.ts`,
  `docs/plans/opentelemetry/README.md`.
