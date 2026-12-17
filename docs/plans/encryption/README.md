# @bunnery/encryption: public-key encryption between a frontend and its API — plan

Status: **approved by the user (2026-12-17)**: the four choices of §2, the
names of §12 and the recommendations of §13. PR-E1 is next; nothing is built
yet. Written against `develop` at `e3fc043a`, on Bun
1.5.0-canary.1+a3eb13914, linux-x64.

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
head      { m: method, p: path, t: content type, at?: sent at (ms), id?: message id }
          { purpose } for a single value
```

- **Everything before the records is bound** through HPKE's `info`, with the
  label `bunnery/encryption/1` and the app's optional `audience`. A message
  for staging does not open in production even if the keys were shared.
- **The route is inside the message.** The server compares `m` and `p` with
  the request it received and answers `WRONG_ROUTE`. Kept as associated data
  instead, the same mistake would be an unexplained decryption failure.
- **The fourth byte** is a request's suite or a reply's kind. A reply's is 128,
  apart from every suite's number (2 was planned here before suite 2 existed).
- **Records** are exactly 64 KiB, and only the last may be shorter: with short
  ones, a 5 MB message took 332 ms to open instead of 30 (measured in E1's
  review). They let a reply stream, and let uploads stream later without a new
  format. A streamed reply that must flush early needs its own rule (E2). The last-record flag makes a cut-off message
  fail rather than look complete.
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
  refreshes once, encrypts again and resends; that is safe, since the first
  message was never opened. One with built-in keys fails.

## 8. HTTP

**`encryptedRoute(decryptor, options)`** is ordinary middleware, placed before
`validate()`:

1. A plain body is refused with `415 ENCRYPTION_REQUIRED`. `required: false`
   lets a route take both while clients move over.
2. The body is opened, and `m` and `p` are checked. Behind a gateway that
   rewrites paths, `path: (req) => …` says what the client saw.
3. The request is given its real body and content type, and parsed as usual:
   JSON, form, text, multipart.
4. Everything the route answers afterwards is encrypted, **errors included**:
   it registers a response transform with `{ first: true }`.

**Needed in `@bunnery/common`:** a public `req.replaceBody(bytes, contentType)`.
**Measured:** `req.body = …` is enough for JSON, but an upload only parsed
after writing the private `_buffer` and the content type header. The
replacement is held to the same `maxContentLength`.

**Replies:**

- The HTTP **status stays visible**, so retries, proxies and monitoring keep
  working. The body and its content type are inside.
- `Cache-Control: no-store`, and `ETag` is removed: a hash of the plain text
  would show when two replies are equal.
- Encryption runs before `compression()`, which then skips the type.
  Compressing first would leak the content through its size.
- `@bunnery/cache`'s route cache placed after `encryptedRoute` stores plain
  text on the server, and each reader still gets their own encrypted copy.
- A streamed reply (`res.write`, NDJSON, SSE) is encrypted record by record,
  one per write. The browser's `EventSource` cannot read that;
  `@bunnery/client`'s `sse()` can, through the middleware.
- `204` and `304` have no body, so nothing is encrypted.
- A `GET` with an encrypted reply sends its exchange in the
  `x-bunnery-encryption` request header.

**What can still answer in plain text:** whatever runs before the middleware,
such as a 404, a rate limit, a body over the cap, or a proxy's own 502. So the
client **refuses a plain success** (`PlaintextReplyError`) and passes a plain
error through, marked `encrypted: false`. Error codes: `ENCRYPTION_REQUIRED`
415; `MALFORMED`, `DECRYPTION_FAILED`, `WRONG_ROUTE` and `EXPIRED` 400; `POST_QUANTUM_REQUIRED` 400;
`UNKNOWN_KEY` 422; `REPLAYED` 409. No message says more about why a decryption
failed.

**Replays (opt-in):** `replay: { store, windowMs: 300_000 }`. The head's `at`
must be inside the window and its `id` unseen. `memoryReplayStore()` covers one
process. `replayStore(cache)` keeps the ids in a `@bunnery/cache` store shared
by several; the check must be one atomic set-if-absent, which PR-E2 verifies
for each driver it names. Retries by the client are new messages, so they
pass, and business-level idempotency stays the app's job.

**In the client:** a middleware runs once per attempt, after the body was
validated and encoded, so a retry is encrypted afresh. `encryptRoutes` picks
its routes from the generated manifest: `encryptedRoute` documents itself in
OpenAPI as `x-bunnery-encryption`, and `bun-client generate` carries it over.
Without a manifest, `routes: ["POST /payments"]` names them.

**Other packages:** request inspection in `@bunnery/security` that reads
bodies must run after `encryptedRoute`; IP and header rules are unaffected. An
open costs about 50 µs of CPU, so rate limits go before it.

## 9. Files

The client encodes the form as it does today, boundary included, then encrypts
the whole. File names, types and contents are all hidden. On the server the
existing upload code parses the decrypted bytes (**measured**, a 200 kB PDF
beside a text field).

**It is held in memory on both sides**, twice for a moment: the encrypted and
the decrypted copy. So the cap is separate and explicit: `maxBytes`, 10 MiB by
default, checked against the declared length first. Over it, the client throws
before encrypting and the server answers 413. Streaming a large upload through
decryption straight to disk is later work; the record format already allows it.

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

## 11. WebSocket

This is the largest part: it needs changes in both channel implementations.

- **One exchange per connection.** The client's first frame carries the
  encrypted hello. Both directions then use keys derived from it, with a
  counter per direction, so frames cannot be replayed, reordered or dropped
  unnoticed. A reconnect makes a new exchange.
- **Cost (measured):** about 1.2 µs to encrypt a 200 B frame on the server.

What has to change, read from the code:

- **`ChannelCodec` is synchronous and WebCrypto is not.** `@bunnery/client`'s
  `channel()` gets an asynchronous step after the codec, with a queue that
  keeps frames in order.
- **The offline buffer holds encoded frames.** They would be encrypted for a
  connection that is gone, so the buffer keeps plain messages and encrypts as
  they are sent. Pending requests that are resent need the same.
- **`publish()` sends one text to every subscriber**, through Bun. With a key
  per connection that cannot work, so an encrypted channel loops over its own
  subscribed sockets and encrypts for each. The cost grows with the number of
  subscribers. The type and the README say so, and `server.publish()` from
  outside the channel is documented as bypassing it.

**The channel's definition only says `encrypted: true`.** It can live in a
module the browser imports too (`channelContract`), so a decryptor must never
go in it. Each side brings its own half: the server
`chat.handler(handlers, { decryptor })`, the client
`channel(…, { encryptor })`. A missing half is a `ConfigError` at start-up. A
client that does not send the hello is closed with `1008`.

`@bunnery/nest`'s gateways come last (PR-E7): their adapter writes frames in
its own places.

## 12. Names

| Name | Entry | What it is |
|---|---|---|
| `createEncryptor({ publicKeys, audience? })` | `.` | `encrypt(value, { purpose })`, and what the transports build on |
| `encryptedFetch(encryptor, options?)` | `.` | a `fetch` that encrypts and opens the reply |
| `Encrypted<T>` | `.` | the string type of an encrypted value |
| `EncryptionUnsupportedError`, `PlaintextReplyError`, `DecryptionError` | `.` | the errors |
| `createDecryptor({ keys, audience?, requirePostQuantum? })` | `./server` | `decrypt(value, { purpose })`, `stats()` |
| `generateEncryptionKeys()`, `bunnery-encryption keygen` | `./server`, the command | a key pair |
| `encrypted(decryptor, schema, { purpose })` or `{ fields }` | `./server` | a Standard Schema that decrypts, then validates: the whole value, or the named fields of an object. `fields` was added in E1, because zod and valibot refuse another library's schema inside an object of theirs (measured) |
| `encryptedRoute(decryptor, options?)`, `publicKeys(decryptor)` | `./http` | the middleware and the key route |
| `memoryReplayStore()`, `replayStore(cache)` | `./http` | the replay stores |
| `encryptRoutes(encryptor, options)` | `./client` | the `@bunnery/client` middleware |
| `req.replaceBody(bytes, contentType)` | `@bunnery/common` | the new seam |
| `encrypted: true`, `{ decryptor }`, `{ encryptor }` | the channel definition, `handler()`, the client's `channel()` | WebSocket encryption |
| `EncryptionModule`, `@Encrypted()` | `@bunnery/nest/encryption` | Nest |
| `ENCRYPTION_PRIVATE_KEYS`, `ENCRYPTION_PUBLIC_KEY` | the docs | the suggested variables; the package reads neither |

`.` and `./client` are browser-safe, `sideEffects: false`, with a size budget of
7 kB minified for an app importing `createEncryptor` alone (5 kB before the
hybrid). `@bunnery/common`,
`@bunnery/client` and `@bunnery/cache` are optional peers, each needed only by
the entry that names it.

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
6. **An outside review of the package before it leaves a `next` release.** Its
   failures would be silent, and tests do not find every kind.

## 14. PRs in order

Each lands with its tests, its README text, its site pages and the rebuilt
agent skill.

| PR | What | Depends on |
|---|---|---|
| E1 | the package: format, both implementations, RFC vectors, key ring, `encrypt`/`decrypt`, `encrypted()`, `keygen` | — |
| E2 | `req.replaceBody` in common; `./http` with replies, streamed replies and the replay check; `encryptedFetch`; the key route | E1 |
| E3 | `./client`, `x-bunnery-encryption` in OpenAPI and the generated manifest | E2 |
| E4 | files | E2 |
| E5 | `@bunnery/nest/encryption`; its Nest matrix columns | E2, E4 |
| E6 | WebSocket channels in common and client | E1 |
| E7 | Nest gateways | E5, E6 |
| E8 | examples, a playground page that shows the wire beside the plain text, the site's guide | E1 to E7 |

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
