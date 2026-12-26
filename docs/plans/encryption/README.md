# @bunnery/encryption: public-key encryption between a frontend and its API — plan

Status: **approved by the user (2026-12-17)**: the four choices of §2, the
names of §12 and the recommendations of §13. PR-E1 is built (#1147), and
PR-E2 is on it. PR-E3 (`./client`) is built, and
PR-E5 (`@bunnery/nest/encryption`), and PR-E7 (Nest gateways). Written against `develop` at `e3fc043a`, on Bun
1.5.0-canary.1+a3eb13914, linux-x64. E1 to E8 shipped in 4.2.0 as a preview.
§16 (2026-12-18) adds E9 to E12: sign-in, the consoles, their live feed and
debugging, from #1169 and #1170.

**Measured** means it was run on this machine for this plan, by the scripts in
[`evidence/`](evidence/README.md). **Assumed** means it was not.

## Contents

- [1. What it is](#1-what-it-is)
- [2. What is decided](#2-what-is-decided)
- [3. What it protects, and what it does not](#3-what-it-protects-and-what-it-does-not)
- [4. How it is used](#4-how-it-is-used)
- [5. The cryptography](#5-the-cryptography)
- [6. The message format](#6-the-message-format)
- [7. Keys](#7-keys)
- [8. HTTP](#8-http)
- [9. Files](#9-files)
- [10. NestJS](#10-nestjs)
- [11. WebSocket](#11-websocket)
- [12. Names](#12-names)
- [13. Recommendations](#13-recommendations)
- [14. PRs in order](#14-prs-in-order)
- [15. Tests that must exist](#15-tests-that-must-exist)
- [16. Sign-in, the consoles and debugging](#16-sign-in-the-consoles-and-debugging)

## 1. What it is

The frontend encrypts with a **public** key. Only the backend, which holds the
**private** key, can decrypt. Three shapes share one format:

1. **A whole request body.** The route handler reads `req.body` as usual,
   already decrypted and validated. The reply goes back encrypted too.
2. **Single values** (a card number, a national ID). They travel as a string
   inside an ordinary body, and stay encrypted until code asks for them.
3. **Any data**: text, JSON or bytes, with no HTTP involved.

**Measured:** the whole-body round trip already works through `BunRouter`,
`BunHttpAdapter` and `@bunnery/client`, with **no change to those packages**.
Validation ran on the decrypted body, the validation error came back
encrypted, and no field name or value was readable in the messages sent.

## 2. What is decided

| Question | The user's answer (2026-12-17) |
|---|---|
| Where the code lives | a new package, `@bunnery/encryption`, with no runtime dependency |
| Direction | requests **and** replies in the first version |
| First version | the `@bunnery/client` option, NestJS decorators, file uploads and WebSocket messages |
| Replays | an opt-in check; every message is always tied to its route |
| Post-quantum (decided in E1) | a hybrid, X25519 with ML-KEM-768, before the first release: used wherever the browser has ML-KEM, X25519 alone elsewhere, and a server may refuse that. `fields` on `encrypted()` was approved with it |
| A refused decrypted value (found in E1) | its issue gives the path and a fixed message, and what the schema throws is replaced: arktype, valibot and yup quote the value, even at another field's path, and the default log printed it. The schema runs again on the value as sent, and only messages from that run are passed on |

## 3. What it protects, and what it does not

HTTPS already encrypts the connection. This adds protection **between the
place HTTPS ends and the handler**: a CDN, a load balancer, an API gateway, a
request log, an error tracker or an analytics tool that sees the plain HTTP
request. It does not replace HTTPS.

The README and the site say the following plainly:

- **It does not protect against a changed page.** Whoever can alter the
  JavaScript the browser loads can read the data before it is encrypted, or
  swap the public key. A CDN that serves the page is in that position. One
  that only passes API calls through is not, if the key is built into the app
  (§7).
- **It does not say who sent a message.** Anyone can encrypt with a public
  key. Sessions, tokens and CSRF protection are still needed.
- **It is not end-to-end between users.** The server reads the data.
- **The URL, the query, the headers, the status and the sizes stay visible.**
  The method, the path, the query and the status cannot be changed, and the
  headers can.
- **A stolen private key opens every request captured under it.** That is how
  this kind of encryption works (no forward secrecy for the receiver), so keys
  are rotated and old ones destroyed (§7).
- **It needs a secure page.** Browsers offer the crypto only on HTTPS and
  localhost. **Measured** in Chrome 158: on `http://<LAN address>`,
  `crypto.subtle` is missing. The encryptor then throws a clear error. It
  never falls back to sending plain text.

## 4. How it is used

Keys, once: `bunx @bunnery/encryption keygen` prints a private key for the
server's environment and the public key for the frontend.

**The server:**

```ts
import { createDecryptor } from "@bunnery/encryption/server";
import { encryptedRoute } from "@bunnery/encryption/http";

const decryptor = createDecryptor({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! });

app.post("/payments", encryptedRoute(decryptor), validate({ body: Payment }), (req, res) => {
  req.body.card;              // decrypted, validated, typed
  res.json({ ok: true });     // encrypted on the way out
});
```

**The frontend, with `@bunnery/client`:**

```ts
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";

const encryptor = createEncryptor({ publicKeys: import.meta.env.VITE_ENCRYPTION_PUBLIC_KEY });
const api = createClient<Routes>({
  manifest,
  middleware: [encryptRoutes(encryptor, { manifest })],   // only the routes that declare it
});
await api.post("/payments", { body: { card, amount } });  // the types do not change
```

**The frontend, with plain `fetch`:** `const send = encryptedFetch(encryptor)`
gives a function called like `fetch`.

**Single values and any data:**

```ts
// Frontend
const card = await encryptor.encrypt("4242424242424242", { purpose: "card" });
await fetch("/profile", { method: "POST", body: JSON.stringify({ name, card }) });

// Backend: by hand, or in the schema, which decrypts and then validates
await decryptor.decrypt(req.body.card, { purpose: "card" });
const Profile = encrypted(decryptor, z.object({ name: z.string(), card: z.string().min(12) }), { fields: { card: "card" } });
```

`purpose` is bound into the message, so a value encrypted as a card cannot be
pasted into another field.

## 5. The cryptography

**HPKE (RFC 9180)**, the IETF standard for encrypting to a public key, in its
base mode, with HKDF-SHA256, AES-256-GCM and two key exchanges:

- **Suite 2, the default: MLKEM768-X25519** (X-Wing, KEM id `0x647a`), from
  draft-ietf-hpke-pq. A message copied today stays closed to a future quantum
  computer, which matters more here than in most places: the copies in logs,
  proxies and databases are what this package is about.
- **Suite 1: X25519**, where the browser has no ML-KEM. **Read 2026-12-17**
  (MDN): Chrome has it from 155, Firefox behind a flag, Safari not.

One 32-byte secret gives both suites' keys, each under its own label, so no
key is used in two exchanges. The suite is sealed in the message. The one piece
not taken from the platform is SHA3-256 of a single block, which Chrome 158
lacks (measured); it is held to `node:crypto`. **Measured:** everything
works on Bun 1.4.2, the floor; ML-KEM is only in WebCrypto there, so opening
suite 2 is asynchronous, and sealing a reply, which needs no new exchange,
stays synchronous. We design no new cryptography. Replies follow the construction of Oblivious HTTP
(RFC 9458 §4.4): the key comes from the request's own exchange, so the browser
needs no key pair of its own.

| | Where | Runs on |
|---|---|---|
| `.` (encrypt, open a reply) | browser, Bun, Node | WebCrypto, asynchronous |
| `./server` (decrypt, encrypt a reply) | Bun | `node:crypto`, synchronous |

**Why two implementations:** a reply is rewritten by a synchronous hook (§8),
and the synchronous one is 3 to 4 times faster on small bodies. Both run the
same test vectors, and each opens what the other seals.

**Measured:**

| Body | WebCrypto seal / open | `node:crypto` seal / open |
|---|---|---|
| 256 B | 221 / 201 µs | 70 / 50 µs |
| 16 KiB | 224 / 204 µs | 73 / 53 µs |
| 1 MiB | 885 / 714 µs | 328 / 481 µs |
| 25 MiB | not run | 16.8 / 14.5 ms |

- Chrome 158 sealed a small message in about 2 ms on a first call, and the Bun
  server opened it.
- Both halves reproduce the RFC's published shared secret (A.1). The rest of
  the key schedule was checked only by the two halves agreeing; PR-E1 adds the
  full vectors.
- **Browsers:** X25519 in WebCrypto needs Chrome 133, Firefox 130 or Safari 17
  (MDN's compatibility data, read 2026-12-17). An older browser gets an
  `EncryptionUnsupportedError`.

**Considered and not chosen:**

- **RSA-OAEP**: 10 times larger keys, and it still needs a second cipher for
  the body.
- **JWE**: more options to get wrong, and no reply construction.
- **`@hpke/core`** (188 kB unpacked): sound, but it is asynchronous only, and
  the parts we need are about 1.5 kB. It becomes a devDependency: a third
  implementation to test against.
- **A P-256 suite** for older browsers: the format has room for it.
- **A JavaScript ML-KEM for Safari and Firefox**: every message would be
  post-quantum at once, for a third-party dependency or lattice code of our own.

## 6. The message format

One format for requests, replies and single values. A body is
`application/vnd.bunnery.encrypted`; a single value is the same bytes in
base64url.

```
request   "BX" | version 1 | suite | key id length | key id | enc (32, or 1120 for suite 2) | records
reply     "BX" | version 1 | kind 128 | response nonce (32)               | records
record    u32 length | ciphertext and tag      nonce = base nonce XOR record number
                                               AAD   = 1 on the last record, else 0
content   u16 length | JSON head | the body's bytes
head      { m: method, p: path, q?: query, t?: content type, at?: sent at (ms), id?: message id }   a request
          { purpose, type } for a single value
          { s: status, t?: content type } for a reply
```

- **Everything before the records is bound** through HPKE's `info`, with the
  label `bunnery/encryption/1` and the app's optional `audience`. A message
  for staging does not open in production even if the keys were shared.
- **The query is sealed, and a changed one is refused** (the user, 2026-12-17).
  `q` is the raw text after the `?`, and the server compares it with the one that
  arrived, byte for byte and before any parsing, so another order or `+` for
  `%20` is refused too. None and a bare `?` are alike, and then there is no `q`.
  A fragment is never sealed, and a request that arrives with one is refused.
  **Measured**, in Chrome, Bun 1.4.2 and 1.5.0-canary: the text a client's
  `URL.search` gives is the one the server's `req.search` has, for non-ASCII,
  spaces, `+`, quotes, damaged escapes and empty parameters.
- **The route is inside the message.** The server compares `m` and `p` with
  the request it received and answers `WRONG_ROUTE`. Kept as associated data
  instead, the same mistake would be an unexplained decryption failure.
- **The fourth byte** is a request's suite or a reply's kind. A reply's is 128,
  apart from every suite's number (2 was planned here before suite 2 existed).
- **Records** are exactly 64 KiB, and only the last may be shorter: with short
  ones, a 5 MB message took 332 ms to open instead of 30 (measured in E1's
  review). They let a reply stream, and let uploads stream later without a new
  format. The last-record flag makes a cut-off message
  fail rather than look complete.
- **A reply's records have a rule of their own** (E2): any size up to 64 KiB, so
  that each piece is sent as it is written; only the last may be empty; the
  whole head is in the first. A reader cannot know which record is the last
  before the stream ends, so it tries both values of the flag, one AES-GCM
  attempt more per record. Requests keep the strict rule.
- **The reply's key** (E2) is Oblivious HTTP's (RFC 9458, §4.4):
  `secret = Export("bunnery/encryption/1 response", 32)`,
  `prk = Extract(enc | nonce, secret)`, the key and the base nonce expanded
  with the labels `key` and `nonce`. Not given by either RFC, and so the
  points for the outside review: our label, the records under one reply key
  with the last-record flag (as the chunked OHTTP draft does, whose framing
  differs), and the status sealed in the head.
- **`encryptedRoute()`'s own refusals are never sealed** (E2, after its second
  review, 2026-12-17), also when the request did open and when a second
  `encryptedRoute()` refuses it. Every copy of a request has the same reply key:
  somebody could let a payment run, drop its reply, send a copy to the wrong path
  and hand over the sealed `WRONG_ROUTE`, which the client took for the server's
  word. The refusals are constant texts, and the sealing transform lets exactly
  those through. What the **app** answers a copy stays sealed, since it may hold
  data, so a sealed error means "a copy of this request was answered this way" and
  never "it did not run". Only a sealed success says that it ran. The docs ask for
  an idempotency key in the body, and for `replay` on the first of two
  `encryptedRoute()`s.
- **The host is not sealed** (E2, the same review). Decided against: a gateway
  often changes it. The docs ask for an `audience` per tenant.
- **A body that is not sent is cancelled** (E2, the same review), by the sealing
  transform for a `HEAD` and a status without a body. In @bunnery/common, so are
  one whose transform throws, one behind a `304` or a `204`, and one of a
  socket-free `HEAD`; a `res.write()` that a transform refuses goes to the error
  handlers, where it never answered before.
- **One kind never passes for another** (E2): a head with a `purpose` is
  refused as a request, and one without is refused as a value.
- Wrong version, wrong suite, an over-long key id or a trailing byte is
  refused before any key is touched.

## 7. Keys

- **A ring, not a key.** `keys` takes several; the first is current, the rest
  only decrypt. Rotation: add the new key first, ship the frontend, drop the
  old one when nothing uses it. `decryptor.stats()` counts uses per key id, to
  show when that is.
- **Text form:** `bxk1.<id>.<base64url>` (private), `bxp1.<id>.<base64url>`
  (public), the bytes ending in a CRC-32: without it, 9 of 10 one-character
  mistakes in a public key encrypted values nobody could open (measured). Different prefixes, so `createEncryptor` refuses a private key by
  name: the mistake that would ship it to every browser. Secret scanners can
  match `bxk1.` too.
- **`keys` may be an async function**, for a secret manager, reloaded at
  most every 10 seconds when a message names an unknown id.
- **The public key reaches the frontend two ways:**
  - **built into the app** (recommended): nothing between the browser and the
    API can swap it;
  - **fetched** from `publicKeys(decryptor)`, a route the app mounts: rotation
    without a new frontend build, but whoever can alter that reply can swap
    the key. The docs say so beside the option.
- **An unknown key** answers `UNKNOWN_KEY`. A frontend that fetches its keys
  refreshes once, encrypts again and resends. The server never opened the first
  message, unless somebody on the way forged that answer: so the second has the
  same `id` and `at`, and the replay check refuses it (E2). The same `at`, not a
  new one: the id is kept until `at` + 2 windows and a message accepted until
  `at` + 1, however long the answer was held back. One with built-in keys fails.

## 8. HTTP

**`encryptedRoute(decryptor, options)`** is ordinary middleware, placed before
`validate()`:

1. A plain body is refused with `415 ENCRYPTION_REQUIRED`. `required: false`
   lets a route take both while clients move over.
2. The body is opened, and `m`, `p` and `q` are checked. `path` covers the query
   as well: with a `?` in its answer, what follows is the query the client called
   with; without one, the query that arrived is compared. Behind a gateway that
   rewrites paths, `path: (req) => …` says what the client saw.
3. The request is given its real body and content type, and parsed as usual:
   JSON, form, text, multipart.
4. Everything the route answers afterwards is encrypted, **errors included**:
   it registers a response transform with `{ first: true, errors: true }`.
   `errors` was added to @bunnery/common in E2: the adapter answers an error
   nobody handled with a response of its own, which no transform saw.

**Needed in `@bunnery/common`:** a public `req.replaceBody(bytes, contentType)`.
**Measured:** `req.body = …` is enough for JSON, but an upload only parsed
after writing the private `_buffer` and the content type header. The
replacement is held to the same `maxContentLength`.

**Replies:**

- The HTTP **status stays visible**, so retries, proxies and monitoring keep
  working. The body and its content type are inside.
- `Cache-Control: no-store, no-transform`, and `ETag` is removed: a hash of the
  plain text would show when two replies are equal. `no-transform` (E2) is what
  makes a proxy, and our own `compression()`, leave the ciphertext alone.
- **The status is also sealed** (E2), and the client refuses a reply that
  arrives under another: a changed `200` would otherwise look like success.
- **Request headers that steer the reply are removed** once a request is opened
  (E2, after its review): with a guessed `If-None-Match`, a visible `304` said
  whether the guess about the plain reply was right. The same goes for the other
  conditions, `Range`, `Upgrade`, a method override and `Accept-Encoding`.
- Encryption runs before `compression()`, which then skips the type.
  Compressing first would leak the content through its size.
- `@bunnery/cache`'s route cache placed after `encryptedRoute` stores plain
  text on the server, and each reader still gets their own encrypted copy.
- A streamed reply (`res.write`, NDJSON, SSE) is encrypted record by record,
  one per write. The browser's `EventSource` cannot read that;
  `@bunnery/client`'s `sse()` can, through the middleware.
- **A reply without a body** (`204`, `205`, `304`, any to a `HEAD`) carries its
  sealed head in an `x-bunnery-encryption` response header (E2, after its
  review: a forged `204` passed for a success). The transform also names it in
  `Access-Control-Expose-Headers`, always, since a proxy may be what adds CORS.
- A `GET` with an encrypted reply sends its exchange in the
  `x-bunnery-encryption` request header. A message is refused in the place its
  content does not belong (a body, or a type, was sealed and it arrives in the
  header, or the reverse), so a body cannot be dropped on the way. **Measured** (E2): 1,634 characters for
  `/api/me`, 1,696 for a 55-character path, 183 with suite 1. `Bun.serve` takes a
  header of 16,236 on 1.4.2 and 1.5.0-canary; nginx and Apache take 8 kB a line
  by default.

**What can still answer in plain text:** whatever runs before the middleware,
such as a rate limit, a body over the cap, or a proxy's own 502, and the
adapter's empty 404 and its timeout (E2). So the
client **refuses a plain success** (`PlaintextReplyError`) and passes a plain
error through, marked `encrypted: false`. Error codes: `ENCRYPTION_REQUIRED`
415; `MALFORMED`, `DECRYPTION_FAILED`, `WRONG_ROUTE` and `EXPIRED` 400; `POST_QUANTUM_REQUIRED` 400;
`UNKNOWN_KEY` 422; `REPLAYED` 409. No message says more about why a decryption
failed.

**Replays (opt-in):** `replay: { store, windowMs: 300_000 }`. The head's `at`
must be inside the window and its `id` unseen. `memoryReplayStore()` covers one
process. `replayStore(cache)` keeps the ids in a `@bunnery/cache` store shared
by several; the check must be one atomic set-if-absent. E2 uses the cache's
atomic `increment` (the first to count to 1), and tests Redis, Postgres, MySQL,
MariaDB, SQLite and MongoDB with many claims of one id at once from several
connections, beside a look-then-write control that fails. Retries by the client are new messages, so they
pass, and business-level idempotency stays the app's job.

**In the client:** a middleware runs once per attempt, after the body was
validated and encoded, so a retry is encrypted afresh. `encryptRoutes` picks
its routes from the generated manifest: `encryptedRoute` documents itself in
OpenAPI as `x-bunnery-encryption`, and `bun-client generate` carries it over.
Without a manifest, `routes: ["POST /payments"]` names them.

**As built (E3):**

- `encryptRoutes` calls `encryptedFetch` with the rest of the client's pipeline
  as its `fetch`, so there is one implementation of every check.
- The extension's value is `{ mediaType }`, and the manifest's fact is
  `encrypted: true`. `encryptedRoute` carries the extension under
  `Symbol.for("@bunnery/common.operationExtensions")`, written by value, since
  it imports only types; `listRoutes()` collects it as `extensions`.
- A path that is constrained by a pattern, or by a host, is listed from its own
  callbacks alone, so an `encryptedRoute` in a `use()` before it is not seen
  (the generator already warns). Such a route is named in `routes`.
- What would go in plain text by mistake fails first: a route that is not in the
  manifest and nothing to encrypt at start-up; an encrypted route called by its
  address, and a middleware after this one that replaces the request, before
  anything is sent.
- A key that never loads now ends with the request's own signal, in
  `encryptedFetch` too: a client's timeout did not reach it.
- E5's guard must carry the same symbol itself: Nest wraps what it registers.

**Other packages:** request inspection in `@bunnery/security` that reads
bodies must run after `encryptedRoute`; IP and header rules are unaffected. An
open costs about 50 µs of CPU, so rate limits go before it.

## 9. Files

The client encodes the form as it does today, boundary included, then encrypts
the whole. File names, types and contents are all hidden. On the server the
existing upload code parses the decrypted bytes (**measured**, a 200 kB PDF
beside a text field).

**It is held in memory whole on both sides**, so the cap is separate and
explicit: `maxBytes`, 10 MiB by default. Over it, the client throws a
`RangeError` before encrypting and the server answers 413, `TOO_LARGE`. Streaming
a large upload through decryption straight to disk is later work; the record
format already allows it.

**Built in E4:**

- E2 already carried every body `fetch` takes, and every kind of download
  (**measured** on Bun 1.4.2, 1.5.0-canary and in Chrome 158). E4 added the cap,
  the tests and the docs.
- **`maxBytes` measures the plain body on both sides**, so one number has one
  boundary. The server first refuses what no body of that size could make (the
  longest key id, `enc` and head, and 20 bytes a record), by its declared length or
  while it is read, and the exact size once opened. Its refusal is plain, as its
  others are.
- **The smallest limit wins**: the app's on the encrypted request, `maxBytes`, the
  app's on the opened body's type, then the form's own. "Before reading" holds with
  the app's `deferBody` alone: otherwise the adapter has read the body before any
  middleware runs.
- **Memory**, the peak above idle for one 10 MiB upload (**measured**): 63 to 71
  MiB in Chrome's renderer, 35 MiB on the server (48 before E4 removed two copies),
  16 MiB on the server without encryption.
- **A download's name is hidden** (the user, 2026-12-17): `Content-Disposition`
  is sealed in the reply's head as `d` and taken off the reply.

## 10. NestJS

`@bunnery/nest/encryption`, with `@bunnery/encryption` as an optional peer:

```ts
@Module({ imports: [EncryptionModule.forRoot({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! })] })

@Post("payments")
@Encrypted()
pay(@Body() body: PaymentDto) { … }
```

`@Encrypted()` applies a **guard**. **Measured:** the guard ran before the
pipes, so the DTO is validated on the decrypted body, and a pipe's `400` came
back encrypted through the exception filter. An interceptor could not do the
second part: filters answer outside it. Global and controller guards run first,
so a caller is authenticated before any decryption is done. `forRootAsync`
follows the other modules. `@Encrypted` on a controller covers its methods, and
it composes with `FileInterceptor`.

**As built (E5):**

- The guard runs `encryptedRoute()` itself, so there is one implementation.
  Options are looked for on the handler, then the controller, then the module;
  with the decorator on both, the first guard already has the merged ones, so
  `replay` claims an id once, and before any guard between the two.
- **After a refusal the guard's promise never settles.** `encryptedRoute()` has
  answered, and the adapter waits for the answer, not for the guard. `false` or
  an error would have an exception filter answer once more, in a form whose
  `code` the client cannot read (it loads the key again on `UNKNOWN_KEY`).
- **Guards order:** global, controller, handler, and nearest decorator first
  among one target's. So `@Encrypted()` is written above `@UseGuards(AuthGuard)`.
- **The document's extension is reflect-metadata on the method**, written while
  the app is created, under the symbol `listRoutes()` reads (which now reads
  metadata too) and under `@nestjs/swagger`'s key. Nest copies a method's metadata
  onto what it registers, and no property. A method that two controllers inherit
  has one document, so a mix is warned about.
- **`@Encrypted()` where it would do nothing stops the app:** one message handler,
  a provider that is no gateway (a whole gateway is §11, E7). The guard also refuses
  a context that is neither HTTP nor a message of an encrypted connection.
- The path needed nothing under a global prefix, URI versioning, `RouterModule`
  or a mounted app: each was tested with the address the client calls.
- Request-scoped providers are constructed before guards run (Nest's order).

## 11. WebSocket

Built in E6. One exchange per connection, and a key and a counter for each
direction. The wire format, the labels and the fixed vectors are in the package
README's "The message format" and in `__tests__/fixtures/channel.json`, which a
second implementation wrote.

- **Cost (measured, with the evidence scripts):** about 1.2 µs to encrypt a 200 B
  frame on the server.

**The channel's definition only says `encrypted: true`.** It can live in a
module the browser imports too (`channelContract`), so a decryptor must never
go in it, and one there is a `TypeError`. Each side brings its own half: the
server `chat.handler(handlers, { decryptor })`, the client
`channel(…, { encryptor })`. A missing half is a `ConfigError` at start-up, and
so is a half for a channel that is not encrypted.

How a connection goes:

1. **Hello**, the client's first frame: an ordinary version 1 message of the
   package, whose head has the path, the query and the subprotocol.
2. **Answer**, the server's first frame: 32 random bytes, and its frame 0, which
   holds "accepted".
3. **Frames.** Both sides derive four secrets (a key and a nonce each) from the
   exchange's export and the answer's random bytes. The counter is not sent.

The decisions, and why:

| Decision | Reason |
|---|---|
| The server adds 32 random bytes to the keys | Without them a copied hello gives the same keys again, and the recorded frames of the first connection replay whole. With them, whoever copies a hello gets a connection that he can neither speak on nor read. So a hello needs no replay store, no time and no id |
| The client sends nothing before the answer opens | A server without the private key cannot answer, and what the client sent would be under keys that a copied hello could meet again. It costs one round trip |
| The counter is not sent, and a frame must open under the next number | Nothing to check twice: a dropped, moved, repeated or changed frame fails in the one place |
| A key for each direction | A frame sent back to its sender does not open |
| The head of a hello has `c`, and nothing else has | A hello is no request or value, and they are no hello, though they share the format and `info` |
| The path, the query and the subprotocol are sealed and compared | Somebody on the way could otherwise lead the client to another channel or room. The host, the cookies and the headers are not: the browser's `WebSocket` does not show them to the page |
| A refused hello closes with `1008`, a broken connection with `4700` | The client's `fatalCloseCodes` hold `1008` and 4400–4499. A broken connection must be opened again, with new keys, and a refused one must not loop |
| A frame that does not open ends the connection, and nothing after it is delivered | Going on would hide that one is missing. The promise is for one connection: the client reconnects by itself, so one dropped frame can remove a chosen message while later ones arrive. Numbering across connections would need state that outlives one on both sides; the README says to use `request()`, an id and a count |
| The close reason is a code, and never an error's text | It is readable on the way |
| An early end cannot be told from a purposeful one, and this is documented | WebSocket's own close frame is not encrypted, and Bun and the browser answer it before our code. A sealed "end" would be one more frame that somebody can drop: the reader would still not know why it is missing |
| 2^32 frames or 2^40 bytes in a direction end the connection, with no new keys within it | Far under AES-GCM's limits. A reconnect gives new keys, and code for changing them would run once in years |
| Nothing is compressed | A compressed size tells what is inside when an attacker can add to it |
| At most 64 KiB of hello, 10 s to send it, and 10 s for the answer | No larger one reaches the cryptography, and no silent connection stays. It is no limit on memory: Bun first collects a whole message, up to `maxPayloadLength` (1 MiB by default), and closes a larger one itself |
| The time limit and the list of sockets hang on a symbol of the handler, which `BunWebSocket` runs | An app that spreads the handler and writes its own `open` or `close` would lose both |
| On an encrypted contract, reading `meta.envelope` throws; the field is in `meta.idField` | Every version before this one reads it as it opens or serves a channel, so with the new contract it stops instead of going on in plain text. With an older contract too, nothing can stop it: the README says to update all |
| A key source that does not answer within 10 s is given up, and asked again by the next connection | Otherwise one load that hangs keeps every later connection waiting for it |
| The server logs a key source's failure once for each load | Anyone can send a hello with an unknown key, and one line for each would fill the log |
| The offline buffer, and requests sent again, keep plain messages | They are encrypted for the connection that takes them |
| `publish()` loops over the channel's own subscribed sockets | Each has its own keys. `ws.publish()` and `server.publish()` go round it. The client refuses their plain frames, and the README says so |
| A dropped frame (Bun's send answering 0) ends the connection | The counter has moved on, so every later frame would fail |
| `typedDataChannel` and `fallback` refuse an encrypted contract | Both would send plain text |
| The client half loads with `import()` when the first channel opens | An app that only encrypts values does not carry it |

There is **no forward secrecy against the server's private key**: whoever records
the connection and later steals the key can read it, as for every message of this
package. Only an ephemeral key of the server's in the answer would change that.

### Nest gateways, as built (E7)

`@Encrypted()` on the gateway's class, and nothing on the adapter. The protocol is
the one above: E6's server half moved from `channel.ts` into
`packages/common/lib/utils/secureSockets.ts`, and `BunWebSocketAdapter` runs the same
code (`packages/nest/lib/gatewayEncryption.ts`).

| Decision | Reason |
|---|---|
| The decorator, and not an option of the adapter or of `@WebSocketGateway()` | It is where the app says it for HTTP, and the keys are the `EncryptionModule`'s. An adapter option would name gateways by path, away from them, and Nest's own options are not ours to add to |
| The socket's own methods are replaced on each encrypted client | Nest, the adapter and the app all write through `client.send`, so one place seals them all in order. Wrapping the packets instead would leave the app's own `send()` plain |
| Subscriptions are kept in JavaScript, and `server.publish()` is wrapped on the first one | Bun's own publish writes the same bytes to all. A client that Bun does not know as a subscriber can never get them |
| A ping or pong with data, a `Blob`, and a close reason are refused or left out | They would leave in plain text. The reason is dropped with one warning and not thrown for, since a close must close |
| `handleConnection` waits for the hello | Otherwise what it sends would have to wait, and it would run for clients who are then refused. A copied hello can still make it run, as §11 says of every connection |
| Gateways that share connections must agree, on the keys and options too, checked while the app starts | Nest hands one socket to all of them. The port the HTTP server is bound to and "none" are one port |
| The path and port of the gateway that Nest is wiring are read from Nest's `WebSocketsController` (`gatewayWiring.ts`) | Nest does not call `create()` for a gateway that repeats an earlier one's path and port, so the adapter guessed, and could bind it to another path. Plain gateways had that bug too |
| An `@Encrypted()` gateway's connection, disconnect and message callbacks get encrypted clients only, filtered in the same place | One guard behind every other check, whatever an adapter subclass does |
| Whoever the router brings to an encrypted gateway's route without being its client is closed with `WRONG_ROUTE`, when a `router.ws()` handler of the app could write to him | The router ignores case and a trailing slash and knows no port, where the adapter compares both |
| Encrypted gateways on another WebSocket adapter stop the app | That adapter would send plain text |
| A guard in a `ws` context accepts an encrypted client only | One more check, for what runs through Nest's own context |

## 12. Names

| Name | Entry | What it is |
|---|---|---|
| `createEncryptor({ publicKeys, audience?, requirePostQuantum? })` | `.` | `encrypt(value, { purpose })`, and what the transports build on. `requirePostQuantum` (the user, 2026-12-17) refuses to encrypt without ML-KEM |
| `encryptedFetch(encryptor, options?)` | `.` | a `fetch` that encrypts and opens the reply |
| `Encrypted<T>` | `.` | the string type of an encrypted value |
| `EncryptionUnsupportedError`, `PlaintextReplyError`, `DecryptionError` | `.` | the errors |
| `createDecryptor({ keys, audience?, requirePostQuantum? })` | `./server` | `decrypt(value, { purpose })`, `stats()` |
| `generateEncryptionKeys()`, `bunnery-encryption keygen` | `./server`, the command | a key pair |
| `encrypted(decryptor, schema, { purpose })` or `{ fields }` | `./server` | a Standard Schema that decrypts, then validates: the whole value, or the named fields of an object. `fields` was added in E1, because zod and valibot refuse another library's schema inside an object of theirs (measured) |
| `encryptedRoute(decryptor, options?)`, `publicKeys(decryptor)` | `./http` | the middleware and the key route |
| `memoryReplayStore()`, `replayStore(cache)` | `./http` | the replay stores |
| `encryptRoutes(encryptor, options)` | `./client` | the `@bunnery/client` middleware |
| `EncryptRoutesOptions` (`manifest`, `routes`) | `./client` | its type (E3) |
| `encrypted: true` in `RouteManifest` | `@bunnery/client` | the manifest's fact (E3) |
| `ListedRoute.extensions` | `@bunnery/common` | the `x-` extensions a route's middleware documents it with (E3) |
| `req.replaceBody(bytes, contentType)` | `@bunnery/common` | the new seam |
| `res.addResponseTransform(t, { errors: true })`, `applyErrorTransforms(req, response)` | `@bunnery/common` | a transform on the adapter's own error answers too (E2); the second is for another adapter, as @bunnery/nest's |
| `maxBytes`, on `encryptedFetch()` and `encryptedRoute()`; the code `TOO_LARGE` | `.`, `./http` | the most bytes a body may have before it is encrypted, and the `413` over it (E4) |
| `EncryptedFetchOptions`, `EncryptedResponse` | `.` | `encryptedFetch`'s types (E2) |
| `EncryptedRouteOptions`, `RefusalCode`, `ReplayStore`, `CounterCache` | `./http` | its types (E2) |
| `encrypted: true`, `{ decryptor }`, `{ encryptor }` | the channel definition, `handler()`, the client's `channel()` | WebSocket encryption |
| `ChannelDecryptor`, `ChannelHandlerOptions` (with `path`), `ChannelEncryptor`; `ChannelMeta.idField` | `@bunnery/common`, `@bunnery/client/channel`; `@bunnery/contract` | the types of those options; an encrypted contract's id field (E6) |
| `EncryptionModule`, `@Encrypted()` | `@bunnery/nest/encryption` | Nest |
| `@InjectDecryptor()`, `DECRYPTOR`; `publicKeysPath`, `{ decryptor }`, `global`, `replay: false` | `@bunnery/nest/encryption` | the decryptor in a provider; the module's own options (E5) |
| `EncryptionModuleOptions`, `EncryptionModuleAsyncOptions`, `EncryptionModuleSettings`, `EncryptedOptions`, `DecryptorSource` | `@bunnery/nest/encryption` | its types (E5) |
| `@Encrypted()` on a gateway; `socketPath` on it and on the module | `@bunnery/nest/encryption` | encrypted gateways, and the path that a client called behind a proxy (E7, approved by the user 2026-12-17) |
| `ENCRYPTION_PRIVATE_KEYS`, `ENCRYPTION_PUBLIC_KEY` | the docs | the suggested variables; the package reads neither |

`.` and `./client` are browser-safe, `sideEffects: false`, with a size budget of
7.5 kB minified for an app importing `createEncryptor` alone (5 kB before the
hybrid, 7 before `requirePostQuantum`), 13.25 KiB with `encryptedFetch` and 15.5 KiB
with `encryptRoutes`.
`@bunnery/common` and `@bunnery/client` are optional peers, each needed only by
the entry that names it. `@bunnery/cache` is none (E2): `replayStore` takes
anything with its `namespace().increment()`, so `./http` names no type of it.

## 13. Recommendations

All approved by the user (2026-12-17).

1. **No fallback for browsers older than Chrome 133, Firefox 130 or Safari 17.**
   (One suite was recommended here; the hybrid replaced that in E1.)
2. **The public key is built into the app** in every guide; the key route is
   the documented alternative.
3. **A plain request to an encrypted route is refused**, and so is a plain
   success reply.
4. **Uploads are capped at 10 MiB** by default.
5. **The status code stays visible.**
6. **An outside review of the package before it leaves a `next` release.**
   (Changed by the user, 2026-12-17: it ships in 4.2.0 marked as a preview, and
   the label goes after the review.) Its
   failures would be silent, and tests do not find every kind.
   [The brief for it](outside-review.md).

## 14. PRs in order

Each lands with its tests, its README text, its site pages and the rebuilt
agent skill.

| PR | What | Depends on |
|---|---|---|
| E1 | the package: format, both implementations, RFC vectors, key ring, `encrypt`/`decrypt`, `encrypted()`, `keygen` | — |
| E2 | `req.replaceBody` in common; `./http` with replies, streamed replies and the replay check; `encryptedFetch`; the key route | E1 |
| E3 | `./client`, `x-bunnery-encryption` in OpenAPI and the generated manifest | E2 |
| E4 | files | E2 |
| E5 (built) | `@bunnery/nest/encryption`; its Nest matrix columns | E2, E4 |
| E6 (built) | WebSocket channels in common and client | E1 |
| E7 (done) | Nest gateways | E5, E6 |
| E8 (examples and the playground page built) | examples, a playground page that shows the wire beside the plain text, the site's guide | E1 to E7 |
| E9 | sign-in: `before` and `encrypted` on `mountAuth`/`AuthModule`, `markEncrypted`, the login defences on an encrypted body (§16.1) | E5 |
| E10 | the consoles: `fetch` and `encryptor` on @bunnery/ui's mounts (§16.2) | E2 |
| E11 | the jobs console's live feed, encrypted (§16.3) | E6, E10 |
| E12 | debugging in development: the recipe, the debug hook, the production warning (§16.4) | E2, E3, E6 |

E3, E4 and E6 can be built side by side. E1 to E5 are useful without E6 and
E7, so they can be released first.

## 15. Tests that must exist

- The RFC 9180 vectors for the suite, in both implementations, and each opening
  what the other and `@hpke/core` sealed.
- **Tampering:** every byte of a message flipped in turn, cut at every record,
  records swapped or dropped, a reply paired with another request. Each must
  fail, with a control that the untouched message opens.
- **No leak:** a marker value searched for in the bytes sent both ways, in
  logs, in error messages and in `cause`, across success, validation failure
  and a thrown handler. Control: the same search finds it with encryption off.
- A private key given to `createEncryptor` is refused, and no server module is
  reachable from `.` or `./client`. A shared channel definition holds no key.
- A `Buffer` key is copied, not shared or cleared in place (#1143 was this
  bug in @bunnery/cache).
- Hostile lengths in the header are refused before memory is allocated.
- A real browser in the suite, through `Bun.WebView`, as @bunnery/ui does.

## 16. Sign-in, the consoles and debugging

Added 2026-12-18, after 4.2.0 shipped. Two reports from an app that encrypts
its whole admin API found the places where it could not: better-auth's routes
(#1169) and @bunnery/ui's consoles (#1170). Both stayed in plain text,
although they carry the most sensitive bodies an admin app has: passwords,
one-time codes, job payloads, ban subjects and agent details.

### 16.1 Sign-in (E9, #1169)

**The gap.** `AuthModule` mounts better-auth on the adapter's router ahead of
Nest's guards, so `@Encrypted()`, a guard, never sees those routes. Plain
`mountAuth()` has the same shape: nothing documented runs before it. The
reporter's workaround (a handler registered from `forRootAsync`'s factory)
works only because of the order in which Nest builds the module.

**Decided (the user, 2026-12-18): both.**

- `before: RouterHandler[]` on `mountAuth()`'s options, which `AuthModule.forRoot`
  and `forRootAsync` pass on: handlers that run first on the auth base path.
  Neither @bunnery/auth nor @bunnery/nest/auth depends on @bunnery/encryption for
  it: `forRootAsync` injects `DECRYPTOR` and returns
  `before: [encryptedRoute(decryptor)]`.
- `encrypted: true | EncryptedOptions` on `AuthModule`, the shortcut: the app's
  `EncryptionModule` decryptor and defaults, refused at start-up without one,
  as `@Encrypted()` is. Its peer scoping is the builder's to prove: the `./auth`
  entry's declarations may not reach @bunnery/encryption unless
  `consumer-check.json` declares it.
- `markEncrypted(document, { paths? })` in `./http`: writes
  `x-bunnery-encryption` on an OpenAPI document's operations, so
  `bun-client generate` marks better-auth's routes `encrypted: true` and
  `createAuthClient` encrypts them from its manifest. Any OpenAPI document
  works, not only better-auth's.

**What else it touches.**

- **The login defences.** `authSignInProfiles(auth).identify` reads the attempted
  username from the sign-in body. A security middleware that runs before the
  decryption reads ciphertext, finds no username, and the per-username
  defences (attempts per username, credential stuffing, password spraying)
  stop **silently**. E9 must prove the combination: a test where they fire
  through an encrypted sign-in, and a control where the order is wrong. At the
  least that wrong order must be warned about, never silent. Address limits
  should still come before the decryption, which costs the server work.
- **Step-up and unlocking.** `stepUpHandler` and `authSessions`' lock screen
  take passwords and authenticator codes outside better-auth's base path.
  `app.use(path, encryptedRoute(...))` in front of them is the recipe; E9 tests it.
- **The WebSocket handshake.** `AuthService` reads the session at the upgrade.
  The handshake carries no body, and keeps working with `before` in place
  (tested in E9).
- **Unchanged:** the session cookie and better-auth's own browser client. A page
  that uses `better-auth/client` rather than `createAuthClient` sends plain
  requests, which `required: true` refuses with `415`: the docs say so.

### 16.2 The consoles (E10, #1170)

**The gap.** `mountJobsUi` and `mountSecurityUi` call their APIs through the
global `fetch` (`mountFetch`, `app/kit/mount.tsx`), with no way to wrap it.

**Decided (the user, 2026-12-18): both.**

- `fetch` on `MountOptions`: every API call a mounted UI makes goes through it,
  after the UI's own headers and credentials. It works for any wrapper, not
  only encryption.
- `encryptor` on `MountOptions`, the shortcut: the UI wraps its calls with
  `encryptedFetch` itself. @bunnery/encryption becomes an optional peer of
  @bunnery/ui, needed only when it is passed, and an app that passes neither
  bundles none of it (`treeShaking.test.ts`, `budget.test.ts`).
- E10 lists every request a mounted UI makes and says which the option covers
  (the security console's step-up page, the docs viewer's "try it").

**Still open, for later:** the consoles `jobsUi()` and `securityUi()` serve as
whole pages have no host app to pass an encryptor; a page they serve would need
the public key in its injected config. The docs viewer's "try it" sends to the
documented API, which refuses plain requests on an encrypted route. Neither
was asked for in #1170.

### 16.3 The jobs console's live feed (E11)

**Decided (the user, 2026-12-18): encrypt it now**, rather than document that it
stays on TLS alone. The Events section's WebSocket speaks @bunnery/jobs' own
protocol (`lib/api/ws/`), not a channel contract, so neither E10's `fetch` nor
§11's channels cover it.

**Built: the bun-jobs.v1 protocol, unchanged, inside §11's channel format.**

- **The option.** `createJobsApi({ websocket: { encryption: { decryptor,
  path?, allowPlain? } } })`, the type `JobsApiWebSocketEncryption`. The
  decryptor is any `ChannelDecryptor` (`createDecryptor()` of
  `@bunnery/encryption/server`), so @bunnery/jobs never imports
  @bunnery/encryption (a devDependency, for its tests). `path` is the address
  the client sealed, for a proxy that rewrites it; `allowPlain` (default
  `false`) keeps plain clients during a migration. A malformed option is a
  `ConfigError`.
- **The subprotocol.** `JOBS_API_WS_ENCRYPTED_SUBPROTOCOL =
  "bun-jobs.v1.encrypted"`, also in `@bunnery/jobs/api/contract`. A plain
  client is refused at the upgrade with `400 UNSUPPORTED_SUBPROTOCOL` unless
  `allowPlain`; an API without `encryption` refuses the encrypted one the same
  way. `/meta`'s `websocket.encrypted` says which (always a boolean now; absent
  from an older API).
- **The server.** `lib/api/ws/attach.ts` runs @bunnery/common's internal
  `lib/utils/secureSockets.ts`, as `channel()` and @bunnery/nest's gateways do:
  the first binary message is the channel hello, the session starts once it is
  accepted, and every frame after it is sealed (`SessionSocket` over
  `transmit`/`close`). A connection awaiting its hello counts towards
  `maxConnections`, and `close()` ends it with `1001`. The close codes are the
  channel ones: `1008` refused, `4700` broken (a tampered frame, a plain one),
  `1011` encryption unavailable.
- **Nest.** `BunJobsApiModule` takes the option through its `createJobsApi`
  options with no code change (`packages/nest/__tests__/jobsApiEncrypted.nest.test.ts`,
  beside a gateway).
- **The console.** With `encryptor`, a mounted jobs console opens the socket
  through `encryptor["~channel"]` (`app/jobs/live/encrypted.ts`), offering only
  `bun-jobs.v1.encrypted`, and never downgrades: against an API whose `/meta`
  does not say `websocket.encrypted: true`, it opens no socket, its live status
  says why, and its screens poll. An older console, or one mounted without
  `encryptor`, is refused by an encrypted socket and polls too.
- **The pitfall.** `encryptedRoute()` on the API's base path refuses the
  upgrade (`415 ENCRYPTION_REQUIRED`): attach the socket first, or keep `/ws`
  out of it, or serve it on `websocket.port`. The README, the consoles' how-to
  and its example attach it first; a test holds both orders.
- **Proved** by the jobs tests on a real encryptor and decryptor (the wire is
  binary and holds no queue name or protocol word; tampering, another key and
  a plain frame are refused; negative controls: a plain client let in, and a
  server sending plain, each fail them), the console's unit tests (no plain
  socket is ever made, with a negative control), and an e2e case in Chrome
  (`encryptedMount.e2e.test.ts`: every frame both ways binary, none readable).
- **Follow-up (#1299):** a public client of the socket for apps, the
  console's client moved into `@bunnery/jobs/api/contract`
  (`connectJobsLive`): [`jobs-live-client.md`](jobs-live-client.md),
  approved 2026-12-25.

### 16.4 Debugging in development (E12)

The user asked (2026-12-18) whether encryption should be switchable, so a
developer can read requests. **No global switch**: left off in production it
would send plain text and say nothing, the failure the adapters' development
mode had until 4.2.0. **Decided (the user, 2026-12-18): all three**, and the
hook's name, `onExchange`.

**As built (E12):**

1. **The recipe**, no new API: the package README's "Debugging in development",
   the site's how-to `/encryption/how-to/debug-encrypted-requests/` (its files in
   `examples/docs/encryption/how-to/debug-encrypted-requests/`, followed by
   `bun run pages`), and a Pitfall in the skill's `references/encryption.md`.
   The server takes `required: process.env.NODE_ENV === "production"`; the page
   sends with plain `fetch` in development. A channel cannot switch: its contract
   is shared, and a plain channel refuses an encryptor, so the recipe points
   channels at `onExchange`.
2. **The hook**:
   - `encryptedFetch(encryptor, { onExchange })` and
     `encryptRoutes(encryptor, { onExchange })`:
     `onExchange?: (exchange: EncryptedExchange) => void | Promise<void>`, where
     `EncryptedExchange` is `{ readonly request: Request; readonly reply:
     EncryptedResponse }` (exported as a type from the root entry). `request` is
     a copy of the plain request with its body; `reply` a `clone()` of what the
     caller gets, with its `encrypted`, `url` and `redirected`. Called once for
     each reply returned (a plain error with `encrypted: false` included), not
     when the call throws; `encryptRoutes()` only for the routes it encrypts.
   - `channel(api, contract, { onExchange })` of @bunnery/client:
     `onExchange?: (exchange: ChannelExchange) => void | Promise<void>`, where
     `ChannelExchange` is `{ readonly direction: "send" | "receive"; readonly
     data: <what WebSocket.send takes> }`: `"send"` once a message is handed to
     the socket (the encrypted one encodes it at once), `"receive"` before the
     codec reads it, an `ArrayBuffer` as a copy. Built in the client's
     `Connection`, so it works on any channel; every handle sharing a socket is
     told of every message on it.
   - **A throw or a rejection never breaks the exchange.** The hook is called at
     once inside an async arrow, so both become a rejection, which is logged:
     `console.error("onExchange threw; the exchange went on", error)` for the
     HTTP half (the root entry has no logger), and the client's `logger.error(
     "<path>: onExchange threw", error)` for a channel. Not `reportError()`:
     Bun ends the process on it (measured on 1.4.2 and 1.5.0-canary.1).
   - No type check of the option, to keep the bundles small: a value that is not
     a function is called, throws a `TypeError`, and is logged as above.
   - **Sizes.** `createEncryptor` alone is unchanged (7,734 bytes; 7,730 on
     1.4.2). `encryptedFetch` +275 (13,461 → 13,736) and `encryptRoutes` +297
     (15,654 → 15,951): `FETCH_BUDGET` 13.25 → 13.5 KiB, `ROUTES_BUDGET` 15.5
     → 15.75 KiB. @bunnery/client's `./channel` 14,781 → 15,085 minified, 5,520
     → 5,618 gzipped (5,562 → 5,665 on 1.4.2): `CHANNEL_BUDGET` 14.5 → 15 KiB
     minified and 5.5 → 5.75 KiB gzipped.
3. **The warning**: `encryptedRoute()` logs once for each decryptor (a
   `WeakSet`), when it is made, with `required: false` while
   `process.env.NODE_ENV === "production"`, through @bunnery/common's default
   console logger named `bun-encryption` (`./http` may import @bunnery/common
   at run time; it has no `logger` option, and adding one is a new name):
   "encryptedRoute(): required is false while NODE_ENV is production, so
   requests that are not encrypted are accepted and answered in plain text. Set
   required: true once every client encrypts". On Nest, `EncryptionService`
   builds every route's `encryptedRoute()` as the application starts (and the
   module's defaults in its constructor), so `@Encrypted({ required: false })`
   and `forRoot({ required: false })` warn then, through the same code, once.
