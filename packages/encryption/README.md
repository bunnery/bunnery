# @bunnery/encryption

> **Preview.** This package is new in 4.2.0, and no security expert outside the
> project has reviewed it yet. It follows published standards and is tested
> against their vectors and another implementation, but that is not the same.
> Don't let it be the only thing that protects sensitive data until the review
> is done. Its API may still change in a minor version.

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/encryption/).

Encrypt a value, whole requests and their replies, or a WebSocket channel, in
the frontend with a **public key**, and decrypt them in the backend with the **private key**.
Whatever sits between the two, such as a CDN, a load balancer, a request log or
an error tracker, sees encrypted bytes in place of what you encrypted. The rest
of the request stays readable to it, cookies included:
[what it protects, and what it does not](#what-it-protects-and-what-it-does-not).

It is [HPKE (RFC 9180)](https://www.rfc-editor.org/rfc/rfc9180) on the
platform's own cryptography: WebCrypto in the browser, `node:crypto` and
WebCrypto on the server. Where the browser can, it also protects against a future quantum
computer. No dependency, and nothing to configure about the algorithm.

## Contents

- [What it protects, and what it does not](#what-it-protects-and-what-it-does-not)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Encrypting](#encrypting)
- [Post-quantum protection](#post-quantum-protection)
- [Decrypting](#decrypting)
- [Decrypt and validate in one schema](#decrypt-and-validate-in-one-schema)
- [Encrypting a value to store](#encrypting-a-value-to-store)
- [Whole requests and replies](#whole-requests-and-replies)
- [With @bunnery/client](#with-bunneryclient)
- [What stays readable](#what-stays-readable)
- [Refusing a request that was sent before](#refusing-a-request-that-was-sent-before)
- [Encrypted WebSocket channels](#encrypted-websocket-channels)
- [Debugging in development](#debugging-in-development)
- [Serving the public key](#serving-the-public-key)
- [Keys and rotation](#keys-and-rotation)
- [Errors](#errors)
- [The message format](#the-message-format)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## What it protects, and what it does not

HTTPS already encrypts the connection. This protects a value **between the
place HTTPS ends and your handler**. It does not replace HTTPS.

- **It does not protect against a changed page.** Whoever can alter the
  JavaScript a browser loads can read the value before it is encrypted, or
  swap the public key. A CDN that serves your page is in that position; one
  that only passes API calls on is not, if the key is built into the app.
- **It does not say who sent a value.** Anyone can encrypt with a public key.
  Sessions, tokens and CSRF protection are still needed, and so is validation.
- **It does not protect against someone who has the session.** A cookie and an
  `Authorization` header stay readable on the way, and the public key is public.
  Whoever sees both can encrypt a request of their own, send it as your visitor,
  and read the reply to it. So keep them out of logs, or put what proves the
  session in the encrypted body and check it there.
- **It does not stop a value from being sent again.** An encrypted string
  copied from one request decrypts in another, for the same purpose. For whole
  requests there is [a check for that](#refusing-a-request-that-was-sent-before).
- **Only what is encrypted is hidden**: one value,
  [a request's body and its reply's](#whole-requests-and-replies), or
  [a channel's messages](#encrypted-websocket-channels). The address, the
  headers, cookies included, and the approximate sizes stay visible.
- **A stolen private key opens everything ever encrypted for it.** Rotate keys,
  and destroy the old ones.

## Requirements

- **Server:** Bun 1.4.2 or later (`engines.bun: ">=1.4.2"`).
- **Browser:** Chrome 133, Firefox 130 or Safari 17, or later, on a page
  served over HTTPS or from localhost: browsers offer their cryptography
  nowhere else. [Post-quantum protection](#post-quantum-protection) needs a
  newer one.
- **`@types/bun` 1.4.2 or later** and **TypeScript** 5.9 or later: optional
  peers, for type-checking only.
- **`@bunnery/common`**: an optional peer, for `@bunnery/encryption/http`
  alone. **`@bunnery/client`** is another, for `@bunnery/encryption/client`.
  An [encrypted channel](#encrypted-websocket-channels) is one of
  `@bunnery/common`, and its client is `@bunnery/client`'s.
- **For an encrypted channel, `@bunnery/common`, `@bunnery/client` and
  `@bunnery/contract` 4.2.0 or later, on both sides.** An older one does not know
  `encrypted: true`. With a newer `@bunnery/contract` beside it, it throws a
  `TypeError` as the channel is defined or opened. **When all of them are older,
  nothing warns you: the messages go in plain text.** So update them together, in
  the server and in the frontend. A server that is new enough refuses an older
  client, but only after its first message has left in plain text.
- **No dependency**: installing it installs nothing else.

## Installation

```bash
bun add @bunnery/encryption
bunx @bunnery/encryption keygen
```

The second command prints a key pair as two environment lines. It writes
nothing to disk:

- `ENCRYPTION_PRIVATE_KEYS` (`bxk1.…`) goes in the server's secret store.
  Never commit it, and never send it to a browser.
- `ENCRYPTION_PUBLIC_KEY` (`bxp1.…`) is for the frontend, and is not a secret.

The names are suggestions: the package reads no environment variable.

## Usage

In the frontend:

```ts
import { createEncryptor } from "@bunnery/encryption";

const encryptor = createEncryptor({ publicKeys: PUBLIC_KEY }); // "bxp1.…"

const card = await encryptor.encrypt("4242 4242 4242 4242", { purpose: "card" });
await fetch("/profile", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "Ada", card }), // card is an encrypted string
});
```

On the server:

```ts
import { BunHttpAdapter, validate } from "@bunnery/common";
import { createDecryptor, encrypted } from "@bunnery/encryption/server";
import { z } from "zod";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });

const Profile = encrypted(
  decryptor,
  z.object({ name: z.string(), card: z.string().min(12) }),
  { fields: { card: "card" } }, // the field, and its purpose
);

const app = new BunHttpAdapter();
app.post("/profile", validate({ body: Profile }), (req, res) => {
  req.body.card; // "4242 4242 4242 4242", decrypted and validated
  res.json({ ok: true });
});
```

## Encrypting

`createEncryptor(options)` takes:

| Option | Type | Default | Meaning |
|---|---|---|---|
| `publicKeys` | a string, a list, or a function that returns either | required | The server's public key, `bxp1.…`. Of several, the first is used |
| `audience` | `string` | none | A name both sides agree on, such as `"shop-production"`. A message for one audience does not open in another |
| `requirePostQuantum` | `boolean` | `false` | Refuse to encrypt in a browser without [post-quantum protection](#post-quantum-protection) |

**Build the public key into the app.** A key fetched when the page runs can be
swapped by whoever can alter that answer. A function is called on the first
use, once; after a failure the next call tries again. `encryptedFetch()` also
calls it again when the server no longer has the key.

`encryptor.encrypt(value, { purpose })` resolves to an `Encrypted<T>`, a
base64url string.

- **`value`** is anything JSON can hold, or bytes: a `Uint8Array` or an
  `ArrayBuffer`, which come back as a `Uint8Array`. JSON's rules apply, so a
  `Date` arrives as its string, and a field that is `undefined` is left out.
  What JSON would empty without saying so is refused with a `TypeError`,
  wherever it is in the value: a `Blob`, a `Map`, a `Set`, a promise without
  its `await`, or bytes inside an object.
- **`purpose`** says what the value is for, in 1 to 256 characters. It is
  sealed inside the message, so a value encrypted as a `"pin"` is refused where
  a `"card"` is expected.
- **Each call gives another string**, even for the same value, so encrypted
  values cannot be compared, searched or used as a key.
- **The size stays visible.** The message is a third larger than the value,
  plus about 1,600 characters, or 150 without post-quantum protection: make a
  database column wide enough. Pad a value whose length is itself a secret.

`Encrypted<T>` is a string type of its own: a request typed with it does not
compile when the plain value is passed by mistake.

## Post-quantum protection

A large enough quantum computer, which nobody has yet, would break X25519, the
exchange behind most encryption on the web. A message copied today could then
be read. So each message is encrypted with **two** exchanges at once, X25519
and ML-KEM-768, the post-quantum standard of the US institute NIST
(FIPS 203), and reading it means breaking both.

**The browser must have ML-KEM**, which Chrome does from version 155. Where it
is missing (in December 2026: Safari, and Firefox unless a setting is changed),
the message uses X25519 alone. The encryptor picks for each message, and the
choice is sealed in it: nobody on the way can turn the protection off. A
damaged key is an error, never a reason to use less.

- **`decryptor.stats()` counts both kinds**, so you can see how many of your
  visitors have it.
- **`requirePostQuantum: true` on the encryptor** refuses to encrypt without
  it, with an `EncryptionUnsupportedError` whose `reason` is
  `"post-quantum"`. Nothing is sent.
- **`requirePostQuantum: true` on the decryptor** refuses such a message, with
  the code `POST_QUANTUM_REQUIRED`. It refuses it **on arrival**: the message,
  encrypted with X25519 alone, has already travelled. Set it on both sides:
  the encryptor keeps the data in the browser, and the decryptor tells you of
  a client that did not.

The exchange is the one the IETF is standardising for HPKE, named
MLKEM768-X25519 or X-Wing. It is a draft, with a registered number, and its
parts are finished standards. No browser or Bun API used here is certified
(FIPS 140): ask for that separately if a rule you follow requires it.

## Decrypting

`createDecryptor(options)`, from `@bunnery/encryption/server`, takes:

| Option | Type | Default | Meaning |
|---|---|---|---|
| `keys` | a string, a list, or a function that returns either | required | The private keys, `bxk1.…`, the current one first. One string may hold several, separated by commas or white space |
| `audience` | `string` | none | The same name as the encryptor's |
| `requirePostQuantum` | `boolean` | `false` | Refuse a message without [post-quantum protection](#post-quantum-protection) |

```ts
const card = await decryptor.decrypt(req.body.card, { purpose: "card" });
```

The answer is the JSON value that was encrypted, or a `Uint8Array` for bytes:
whoever has the public key can encrypt any of them, so validate it. A message that does not decrypt throws a
[`DecryptionError`](#errors).

Keys given as text are checked at once, so a wrong one stops the server as it
starts. A function, for a secret manager, is called on the first use. It is
called again when a message names a key it did not return, at most once every
10 seconds. One that has not answered after 10 seconds has failed; a first
call that failed is repeated after a second.

## Decrypt and validate in one schema

`encrypted(decryptor, schema, options)` is a
[Standard Schema](https://standardschema.dev) that decrypts and then validates
with `schema`, which describes the plain data. It goes wherever one is
accepted, such as @bunnery/common's `validate()`. `schema` may come from zod,
valibot, arktype, yup or any other Standard Schema library.

| Option | What is encrypted |
|---|---|
| `{ fields: { card: "card", "address.street": "street" } }` | Those fields of an object, each with its purpose. A path with dots reaches into nested objects, not into lists |
| `{ purpose: "card" }` | The whole value: one encrypted string |

Wrap the object, not the field: a library such as zod accepts only its own
schemas inside `z.object()`.

- A field that is absent or `null` is left to `schema` to accept or refuse.
- A field that does not decrypt is a validation issue at its path, so the route
  answers as it does for any invalid body. `schema` is then not run.
- A value that decrypts and that `schema` refuses is an issue that says
  **where, not why**. Libraries quote the value (`must be digits (was "4242")`),
  and issues end up in logs and answers. Check the value in the form as well,
  before it is encrypted, where you can say why.
- The other fields keep their own messages when those owe nothing to the
  encrypted ones. To know, the schema is run a second time on the value as it
  was sent, and only a message it repeats word for word is kept. So when another
  field is refused as well, an effect in `schema`, such as a database query,
  happens twice.
- **What `schema` throws is replaced** by an error that says where it was
  thrown, without its message. Keeping a value out of what your own code logs,
  remembers between two runs, or rejects with in the background is up to you:
  zod reports an async check that rejects on its own, outside `encrypted()`.
- An object on the way to an encrypted field must be an object: a list or a
  string in its place is refused, since the field could be in it unencrypted.
- A failure to load the keys is thrown: it is the server's fault, not the
  sender's. So is a message for a key the ring does not have while the keys
  cannot be loaded again.
- The input type has `Encrypted<…>` in place of each field, and the output type
  is `schema`'s. A path the schema does not have does not compile, nor does a
  key with a dot in its own name. In a generic function, where the schema's
  fields are not known yet, pass `fields` as a variable of the type
  `EncryptedFields`.
- Its JSON Schema, when `schema` can make one, describes what is really sent, so
  an OpenAPI document does too.

## Encrypting a value to store

No request is needed. `encrypt()` answers text and `decrypt()` takes it, so an
encrypted value can wait in a database column, a job's data or a file, and be
opened much later by the one program that has the private key:

```ts
// The web server has the public key, and cannot read what it stored.
const iban = await encryptor.encrypt(input.iban, { purpose: "iban" });
await sql`INSERT INTO accounts (id, iban) VALUES (${id}, ${iban})`;

// The program that makes the payments has the private key.
const value = await decryptor.decrypt(row.iban, { purpose: "iban" });
```

`createEncryptor` runs in Bun as it does in a browser.

- **Keep every private key that stored values still need.** To drop one, decrypt
  each value and encrypt it again with the new key first. A lost key loses them.
- **Give each column a purpose of its own**, so that a text moved to another
  column does not open there. Put the row's id in it
  (`` `iban:${id}` ``) and a text moved to another row does not either.
- **It hides a stored value, and does not protect it from being replaced.**
  Whoever can write to the database and has the public key can put another
  encrypted value there.
- **A whole value is in memory** while it is encrypted or decrypted.
- **When one program does both**, a public key brings nothing. `sealField()` and
  `openField()` of `@bunnery/cache/encryption` use one secret key, and what they
  answer is much smaller.

## Whole requests and replies

`encryptedFetch()` is a `fetch` that encrypts the request's body and opens the
encrypted reply. `encryptedRoute()` is the middleware at the other end. Between
them, your code stays as it was. Read [what stays readable](#what-stays-readable)
before you rely on it.

In the frontend:

```ts
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const secureFetch = encryptedFetch(createEncryptor({ publicKeys: PUBLIC_KEY }));

const response = await secureFetch("/api/payments", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ card: "4242 4242 4242 4242" }),
});
const receipt = await response.json(); // decrypted
```

On the server:

```ts
import { BunHttpAdapter, validate } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });
const Payment = z.object({ card: z.string().min(12) });

const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor)); // every route under /api
app.post("/api/payments", validate({ body: Payment }), (req, res) => {
  req.body.card; // "4242 4242 4242 4242"
  res.json({ ok: true }); // encrypted on the way out
});
```

It carries what `fetch` does: JSON, forms, uploads, text and bytes, and a
`GET`, whose reply is encrypted too.

### `encryptedRoute(decryptor, options)`

| Option | Type | Default | Meaning |
|---|---|---|---|
| `required` | `boolean` | `true` | Refuse a plain request with a `415`. With `false` it goes through and is answered in plain text, for a while during which older clients still send those, or [in development](#debugging-in-development). With `false` while `NODE_ENV` is `production`, a warning is logged once. [What that gives away](#while-plain-requests-are-still-accepted) |
| `path` | `(req) => string` | `(req) => req.path` | The path the client called, when [a proxy changes it](#behind-a-proxy-that-changes-the-path) |
| `maxBytes` | `number` | `10_485_760` (10 MiB) | The most bytes a body may have before it is encrypted. A larger one is a `413`. [Beside the app's own limits](#how-large-an-upload-may-be) |
| `replay` | `{ store, windowMs? }` | none | [Refuse a request that was sent before](#refusing-a-request-that-was-sent-before) |
| `logger` | `LoggerLike`, from @bunnery/common | a console logger named `bun-encryption` | Where what it logs goes: the warning about `required: false` in production. Any logger @bunnery/common's `resolveLogger` takes: a `Logger`, a function that takes each record, a console-like object, or a pino, bunyan, winston, consola, log4js, tslog or NestJS logger. Its records are named `bun-encryption`. Anything else is a `TypeError` |

- **Put it before `validate()` and the handler**, for one route or with
  `app.use()` for all of them. They then see an ordinary request.
- **Put `cors()`, a rate limit and `compression()` before it.** A browser's CORS
  preflight is never encrypted, so `encryptedRoute()` would refuse it. Opening a
  request costs the server work, which a rate limit should come before. From
  another origin, `cors()` must allow the headers `content-type` and
  `x-bunnery-encryption`; it allows all of them by default. `encryptedRoute()`
  itself exposes the one header the page has to read.
- **Once a request is accepted, what it is answered with is encrypted**: the
  handler's reply, a validation error, an error handler's answer. Some answers
  are not, because they are made elsewhere or have nothing to hide:
  `encryptedRoute()`'s own refusals, what a middleware before this one answers,
  the adapter's own `413` and its timeout, and the empty `404` of a path without
  a route.
- **The app's own size limits hold beside `maxBytes`**, and are checked twice: on
  the request as it arrives, then on the opened body, under the limit of its own
  type. [The smallest wins](#how-large-an-upload-may-be).
- **A body that opens and is not valid JSON** is a `400`. The error leaves the
  parser's reason out, because parsers quote the body, also when a route parses
  later (`requestParsing()`, `req.parseBody(true)`). An upload's error names the
  field it is about. What your own code throws or logs is up to you.
- **Some request headers are removed** once a request is opened, because anyone
  on the way could add them to learn about the reply or to steer it:
  - `If-None-Match`, `If-Modified-Since`, `If-Match`, `If-Unmodified-Since` and
    `If-Range`: whether the status is a `304` would say whether a guess about the
    reply was right. Put a condition, such as the version you expect, in the body.
  - `Range`: a file is always sent whole.
  - `X-HTTP-Method-Override`, `X-HTTP-Method` and `X-Method-Override`: use the
    real method.
  - `Upgrade`: a WebSocket's messages would not be encrypted.
  - `Accept-Encoding`: see the next point.

  What runs before this middleware still sees them. Nothing after it does, and
  `req.request` has lost them too.
- **A handler must not compress its own reply**: ciphertext does not compress,
  and a reply with a `Content-Encoding` is an error, sent whole or with
  `res.write()`. `compression()` leaves encrypted replies alone.
- **A streamed reply is made of text or bytes**, as a plain one is. Any other
  chunk breaks it off with an error.
- **A cache for replies goes before it or after it, and the two differ.** Before
  it, nothing is cached. After it, [@bunnery/cache](https://www.npmjs.com/package/@bunnery/cache)
  keeps the plain replies on your server.

In a NestJS app, [`@bunnery/nest/encryption`](https://github.com/bunnery/bunnery/blob/develop/packages/nest/README.md#encrypted-requests-encryptionmodule)
puts this on a controller or a method, with `@Encrypted()`.

A refused request is answered with
[Problem Details](https://www.rfc-editor.org/rfc/rfc9457) and a `code`:

```json
{
  "type": "urn:bunnery-encryption:error:UNKNOWN_KEY",
  "title": "Unprocessable Content",
  "status": 422,
  "code": "UNKNOWN_KEY",
  "detail": "The request was encrypted with a key this server does not have"
}
```

| `code` | Status | Meaning |
|---|---|---|
| `ENCRYPTION_REQUIRED` | 415 | The request is not encrypted |
| `MALFORMED` | 400 | It is not a message of this format, or not a request: a single value is refused here, as a request is where a value belongs. Or it was moved between the body and the header |
| `UNKNOWN_KEY` | 422 | Encrypted with a key the server does not have |
| `DECRYPTION_FAILED` | 400 | Changed on the way, or encrypted for another `audience` |
| `POST_QUANTUM_REQUIRED` | 400 | The decryptor has `requirePostQuantum`, and the request has no such protection |
| `WRONG_ROUTE` | 400 | It was encrypted for another method, path or query. Behind a proxy, see [`path`](#behind-a-proxy-that-changes-the-path) |
| `TOO_LARGE` | 413 | The body is over `maxBytes` |
| `EXPIRED` | 400 | With `replay`: encrypted longer ago than `windowMs`, or by a clock that is wrong |
| `REPLAYED` | 409 | With `replay`: received before |

None of these is encrypted, also when the request did open, and none says
anything of what was in it. Anyone can send a copy of a request that ran, to the
wrong path for example, and give your page the refusal of the copy. Encrypted, it
would pass for the server's answer to the request itself.

### Behind a proxy that changes the path

The method, the path and the query are sealed, and compared with the ones that
arrive. When a proxy changes the path on its way to your app, `path` says what
the client called:

```ts
// The client calls /v1/items?page=2, and the app gets /items?page=2.
encryptedRoute(decryptor, { path: (req) => `/v1${req.path}` });
```

**The query is still compared with the one that arrived**, as long as the answer
has no `?`. For a proxy that changes the query too, answer it with the path.
What follows the `?` is then taken for the client's query, in place of the one
that arrived:

```ts
// The proxy adds tenant=… in front of the client's own query.
encryptedRoute(decryptor, {
  path: (req) => `${req.path}?${req.querystring.replace(/^tenant=\w+&?/, "")}`,
});
```

What you leave out this way is what anyone on the way can change: here, the
tenant.

### When one server answers several hosts

**The host is not compared**: a request encrypted for `a.example.com` opens at
`b.example.com` too, if both have the private key. When each host is another
tenant, give each a decryptor and an encryptor with an `audience` of its own, or
put the tenant in the body and check it there.

### While plain requests are still accepted

With `required: false`, whoever is on the way can turn a request without a body
into a plain one: they remove the header `x-bunnery-encryption`, and the server
answers the `GET` in plain text. `encryptedFetch()` refuses that reply, but they
have read it. So use `required: false` only where the replies to a `GET` may be
read, and for as short a time as you can.

### `encryptedFetch(encryptor, options)`

It answers a function that takes what `fetch` takes. `options.fetch` replaces
the global `fetch` that sends the request. `options.maxBytes` is the most bytes a
body may have before it is encrypted, 10,485,760 (10 MiB) by default: a larger one
is a `RangeError`, and nothing is sent. `options.onExchange` is given each request
and reply in plain text, [for debugging](#debugging-in-development). The
`Response` has the plain body and its content type, and one property more:

- **`response.encrypted`** is `true` for a reply that was encrypted: your server
  wrote its status and its body, for this request or for a copy of it. It is
  `false` for an error (a status of 400 or more) that came in plain text, such as
  a proxy's `502` or one of the refusals above, and for a redirect that
  `redirect: "manual"` stopped at in a browser. Anyone on the way may have written
  those.
- **Any other plain reply is refused** with a `PlaintextReplyError`, which has
  its `status`. A route that lost its `encryptedRoute()` is noticed at once. That
  holds for a reply without a body too (a `204`, a `205`, a `304`, any reply to a
  `HEAD`): the server's own proves itself in the header `x-bunnery-encryption`.
- **So `response.ok` can be believed when it is `true`**: such a reply was always
  opened, and the request ran.
- **No error says that the request did not run**, encrypted or not. Someone on the
  way can let a payment through, keep its reply, and send a copy without the
  cookie: your page then gets the copy's `401`, encrypted, for a payment that was
  made. An encrypted error says that your server answered a copy of this request
  this way, and nothing more.
- **So put an idempotency key in the body** for anything that must not happen
  twice: an id that your page makes once for each payment and sends again with
  every attempt, and that your server handles once. `replay` does not do that: a
  new attempt is a new request to it.
- **A streamed reply is opened as it arrives**: NDJSON, server-sent events
  (read from `response.body`, since `EventSource` cannot decrypt) or a large
  file. One that was cut off or changed fails where it is read.
- **A key the server no longer has** is loaded again when a function loads it,
  and the request is sent once more, with the same id and time. The server never
  opened the first one. Someone on the way can forge that answer, though, for a
  request that did run. With [`replay`](#refusing-a-request-that-was-sent-before)
  the second one is then refused with `REPLAYED`; without it, the request runs
  twice, as any copy of it would.
- **A redirect does not work**: the message is for the method and the address you
  called, so the route it leads to refuses it.
- **A request without a body carries its message in the header**
  `x-bunnery-encryption`: about 1,650 characters, or 200 without post-quantum
  protection, and a third more than the length of a long path and query. `Bun.serve`
  takes 16 kB of headers, and nginx and Apache take 8 kB a line by default. A
  body that somebody moved there is refused.
- **`integrity` is refused** with a `TypeError`: the browser would compare it with
  the encrypted bytes. So is a `Content-Encoding` header: send the body
  uncompressed. The other options of `fetch` are kept.
- **`response.statusText` is empty**: it is not sealed, so anyone could have
  written it.
- `response.clone()` is a plain `Response`, without `encrypted`.

### Uploading files

Send a form as you do with `fetch`, or a `Blob`, a `File` or bytes. The form is
put together first and then encrypted whole, so its files' names, types and
contents are all hidden, and its fields too:

```ts
const form = new FormData();
form.append("note", "Scan of my passport");
form.append("scan", fileInput.files[0]);

await secureFetch("/api/documents", { method: "POST", body: form });
```

On the server, @bunnery/common's upload handlers see an ordinary form, with any
storage:

```ts
import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  transformUploadOptions,
} from "@bunnery/common";

const scans = transformUploadOptions({
  storageType: "disk",
  dest: "/srv/scans",
  limits: { fileSize: 2 * 1024 * 1024 },
});

// `deferBody`: a request that is too large is refused before it is read.
const app = new BunHttpAdapter(0, { request: { deferBody: true } });
app.use("/api", encryptedRoute(decryptor, { maxBytes: 5 * 1024 * 1024 }));
app.post("/api/documents", async (req, res) => {
  const { file } = await handleMultipartSingleFile(req, "scan", scans);
  res.json({ stored: file?.filename });
});
```

- **What is stored is not encrypted.** Disk storage writes the opened file, also
  when it goes to a temporary folder. A refused upload's files are removed, as
  they are without encryption. An accepted one's stay until you remove them.
- **The limits inside the form hold as ever**: `fileSize`, `files`, `maxCount`, a
  `filter`. Their errors come back encrypted, as the route's other answers do.

#### How large an upload may be

Four limits can apply, in this order. **The smallest one wins**:

| Limit | What it measures | Over it |
|---|---|---|
| The app's `parseBody.maxContentLength`, if it sets one | The encrypted request | The app's `413`, in plain text |
| `maxBytes` of `encryptedRoute()` | The body before it was encrypted: for an upload, the whole form | A `413` with the code `TOO_LARGE`, in plain text |
| The app's `parseBody` limit for the opened body's type, such as `contentTypes.multipart.maxContentLength` | The same body | The app's `413`, encrypted |
| The upload handler's `limits` | Each file, and their number | The handler's error, encrypted |

- **`maxBytes` is the same number on both sides.** It counts the body before it
  is encrypted, so a form that the page may send is one the server takes. The form
  is a little larger than its files: about 200 bytes for each file or field.
- **The encrypted request is larger than the body**, by about 1,300 bytes and 20
  more for each 64 KiB: 4.5 kB for 10 MiB. A `maxContentLength` of the app needs
  that much room above `maxBytes`. An app that gives `parseBody` as an object
  without one has 100 kB for an encrypted request, whatever is in it.
- **When it is refused depends on the app.** By default, @bunnery/common reads a
  body before any middleware runs. So a body that is too large has been read, up
  to the app's own limit, and is not opened. With `request: { deferBody: true }` it
  is refused by its `Content-Length`, before it is read. One without that header is
  read no further than `maxBytes` needs, whatever the app's own limit is.
- **The page knows a file's size before it reads it**, so one that is too large is
  not loaded first. That holds for a `Blob`, a `File` and a form with one, passed
  as `body`.
- **`maxBytes` does not limit a reply.** A large one is opened as it arrives.

**An upload is held in memory, whole, on both sides.** For one of 10 MiB, Chrome
158 used about 70 MiB more at its peak, and the server about 35 MiB more. The same
upload without encryption took 16 MiB on that server. So choose `maxBytes` with the
number of uploads at once in mind, and use something else for very large files.

### Downloading files

Whatever a route answers a file with, `res.download()`, `res.sendFile()`, a
`Blob`, a `Bun.file()`, a `Buffer` or a stream, comes back whole and with its
type:

```ts
const response = await secureFetch("/api/documents/42");
const file = await response.blob(); // file.type is "application/pdf"

const link = document.createElement("a");
link.href = URL.createObjectURL(file);
link.download = "report.pdf";
link.click();
```

- **The file's name is hidden too.** The `Content-Disposition` header, which holds
  it, is encrypted with the reply and is not sent. The page reads it from the
  opened one: `response.headers.get("Content-Disposition")`. That works from
  another origin as well, without naming the header in `cors()`.
- **A link or an `<img>` cannot decrypt.** Their address must be one that
  `URL.createObjectURL()` made, as above. A download cannot be resumed either:
  `Range` is ignored.

### The @bunnery/ui consoles

The jobs and security consoles of `@bunnery/ui`, mounted in a page of your
own, take the encryptor as their `encryptor` option and send every call to
their API with `encryptedFetch()`, the security console's live updates
included. The jobs console's live updates, a WebSocket, are encrypted as a
channel, when its API's socket takes encrypted connections. Attach that
socket first, since `encryptedRoute()` would refuse its upgrade, then put
`encryptedRoute()` before the API:

```ts
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  websocket: { encryption: { decryptor } },
});
api.websocket!.attach(app);
app.use(api.basePath, encryptedRoute(decryptor, { replay }));
app.use(api.basePath, api.router);
```

```ts
mountJobsUi(element, {
  apiBase: "/admin/jobs-api",
  basePath: "/admin/jobs",
  encryptor: createEncryptor({ publicKeys }),
});
```

The console loads `encryptedFetch()` from the encryptor at its first call,
so a page that mounts one without `encryptor` carries none of this package.
With `encryptor`, the jobs console opens its socket only encrypted: against an
API whose socket is not, it opens none and refreshes on a timer. Its client
is @bunnery/jobs' `connectJobsLive({ url, encryptor })`, which a program of
your own can use to read the same events, encrypted
([Watch live events](https://bunnery.kingsleyweb.net/jobs/how-to/watch-live-events/)). The step-up
page the security console opens is
a page of its own, and stays in plain text.
[Encrypt the consoles](https://bunnery.kingsleyweb.net/encryption/how-to/encrypt-the-consoles/)
builds one.

## With @bunnery/client

`encryptRoutes()` is a middleware for
[@bunnery/client](https://www.npmjs.com/package/@bunnery/client) that encrypts
the routes which have `encryptedRoute()`, and opens their replies. Your calls and
their types stay as they were.

```ts
import { createClient } from "@bunnery/client";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { manifest, type Routes } from "./api.gen";

const encryptor = createEncryptor({ publicKeys: PUBLIC_KEY });

const api = createClient<Routes>({
  manifest,
  middleware: [encryptRoutes(encryptor, { manifest })],
});

await api.post("/payments/:id", { params: { id: "42" }, body: { card } });
```

| Option | Type | Default | Meaning |
|---|---|---|---|
| `manifest` | the generated `manifest` | none | Encrypts the routes it marks `encrypted: true` |
| `routes` | a list of keys, such as `"POST /payments/:id"` | none | Encrypts these too |
| `maxBytes` | a whole number above 0 | 10 MiB | The largest body it encrypts, [as `encryptedFetch()`'s](#how-large-an-upload-may-be) |
| `onExchange` | `(exchange) => void` | none | Given the plain request and reply of each route it encrypts, [for debugging](#debugging-in-development) |

**The manifest knows the routes by itself.** `encryptedRoute()` documents every
route it covers: `generateOpenApi()` writes `x-bunnery-encryption` on them, and
`bun-client generate` turns that into `encrypted: true`. Generate it again after
you add `encryptedRoute()` to a route, and run `bun-client generate --check` in
CI. Until then the page sends that route in plain text, which the server refuses
after it has travelled.

Two kinds of route need naming in `routes`:

- A route **with a pattern in its path** (`/items/:id(\d+)`), when
  `encryptedRoute()` is in an `app.use()` before it. The generator warns that it
  could not see what runs before such a route.
- A route of a server whose document has no `x-bunnery-encryption`. You can also
  write it there yourself, with `true` as its value, or with `markEncrypted()`
  (below).

**A document made elsewhere: `markEncrypted(document, { paths? })`.** A document
your app did not generate from its routes, such as better-auth's
(`auth.api.generateOpenAPISchema()`), says nothing of the `encryptedRoute()` in
front of them. `markEncrypted()`, from `@bunnery/encryption/http`, writes the
`x-bunnery-encryption` that `encryptedRoute()` writes on every operation, or on
those `paths` names, so `bun-client generate` marks them `encrypted: true`:

```ts
import { markEncrypted } from "@bunnery/encryption/http";

export default async function authOpenApi() {
  // A module for `bun-client generate --module`.
  return { openapi: markEncrypted(await auth.api.generateOpenAPISchema()) };
}
```

- **`paths`** lists what to mark, as the document writes its paths:
  `"/sign-in/email"` marks every operation of the path, `"POST /sign-in/email"`
  that one operation (the method in any case). better-auth's paths are relative
  to its base path, with parameters in braces (`"/callback/{id}"`). Left out,
  every operation is marked.
- **A path or an operation the document does not have is a `TypeError`**, as is
  an empty `paths`: a route that is missed would go in plain text.
- **It answers a new document** and leaves the one it was given unchanged; what
  it does not change is shared between the two.

**Encrypting sign-in.** better-auth's routes take an `encryptedRoute()` ahead of
them with @bunnery/auth's `mountAuth(app, auth, { before: [encryptedRoute(decryptor)] })`,
or `encrypted: true` on @bunnery/nest's `AuthModule`. With @bunnery/security's login
defences, register it on better-auth's base path before `installSecurity()`
instead, so they read the opened body; @bunnery/auth's README says why.

Mistakes are found early, because a route that is missed goes in plain text:

- **At start-up**, `encryptRoutes()` throws a `TypeError` for a route that is not
  in the manifest, for a key without its method, and when there is nothing to
  encrypt: a manifest from before the routes were encrypted.
- **Without a manifest, give it your route map**: with
  `encryptRoutes<keyof Routes>(encryptor, { routes })` a misspelt route does not
  compile. Nothing else can notice one.
- **A call is matched by its key, not by its address.** `"POST /payments/42"`
  is not the key of `"POST /payments/:id"`. Such a call throws a `TypeError`, and
  is not sent. When it really is another route, which is not encrypted, add its
  key to the manifest: `{ ...manifest, "GET /users/me": {} }`.

**Put it last in the client's `middleware`.**

- **What is before it** works with the plain request and the plain reply: a log
  of your own, a mock, a header that is computed from the body.
- **What is after it** sees the encrypted ones. The middleware of a route and of
  one call always is. It can set headers, which are not encrypted. One that
  replaces `ctx.request` throws a `TypeError` before anything is sent, since what
  it puts there would go in plain text. One that answers without the server gets a
  `PlaintextReplyError`.

It does what [`encryptedFetch()`](#encryptedfetchencryptor-options) does, with
the same checks, so all that is said there holds here too:

- **Retries, timeouts and an abort work as before.** Each attempt is encrypted
  again, and is a new request to `replay` on the server. So put an idempotency key
  in the body of what must not happen twice.
- **Errors are the client's own.** A status your route declares is the result's
  `error`, decrypted and typed. A refusal of `encryptedRoute()`, such as
  `EXPIRED`, has a status the route need not declare: with a manifest that lists
  the route's statuses it is then an `UnexpectedStatusError`, whose `response`
  still has the body to read.
  `response.encrypted`, on the result and on the error, says whether the server
  wrote it: `(result.response as EncryptedResponse).encrypted`.
- **A `PlaintextReplyError` and a `DecryptionError` are thrown as they are**, and
  never retried: the request may have run.
- **Streamed replies and `sse()`** are decrypted as they arrive. `channel()` is a
  WebSocket, which this does not encrypt.
- **The client checks and encodes the body first**, so uploads and forms work.

## What stays readable

Whoever is on the way still sees, for a whole request:

- the method, the address and its query (`?card=…` is **not** hidden), and every
  header, with the cookies and the `Authorization` in them;
- the reply's status and headers, except the content type and the
  [name of a downloaded file](#downloading-files);
- when, how often, and about how much.

What somebody there can **change**:

| | Changed on the way |
|---|---|
| The method, the path, the query, and whether there is a body | Refused by the server: each is sealed and compared |
| The body | Refused by the server |
| The host | **Not noticed**: see [several hosts](#when-one-server-answers-several-hosts) |
| The request's headers, cookies included | **Not noticed** |
| The reply's body, its content type and a file's name | Refused by `encryptedFetch()` |
| The reply's status, with or without a body | Refused by `encryptedFetch()`, unless it becomes an error in plain text: that one has `encrypted: false` |
| The reply's other headers | **Not noticed** |

So put what matters in the body, the account too: with a cookie of their own in
place of yours, somebody could have your server save your card in **their**
account. When that matters, send the account's id in the body, and compare it
with the session's.

**And what can be read can be used.** A cookie that lands in a log is enough for
whoever reads the log to send a request of their own with it, encrypted with your
public key, and to read the reply. Have your proxies and logs leave out `Cookie`
and `Authorization`, or send what proves the session in the body.

A reply's own headers change. `ETag`, `Content-Digest`, `Repr-Digest`, `Digest`
and `Content-MD5` are removed, because equal ones would show equal replies, and
so is `Content-Length`. `Cache-Control` is `no-store, no-transform`.

## Refusing a request that was sent before

Someone who copies an encrypted request cannot read it, and can send it again:
a second payment. `replay` refuses the copy.

```ts
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";

app.post(
  "/api/payments",
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
  pay,
);
```

Every request has a random id and the time it was encrypted, both sealed. The
server accepts one for `windowMs` (default 300,000, which is 5 minutes) and
remembers its id for as long.

- **`memoryReplayStore()`** is for one process. Another process, or the same one
  restarted, does not know the ids. It takes about 150 bytes for each and has no
  limit. Anyone with the public key can add ids, so put a rate limit before
  `encryptedRoute()`.
- **`replayStore(cache)`** shares them between processes, in a
  [@bunnery/cache](https://www.npmjs.com/package/@bunnery/cache) cache. The
  driver must count in one step across processes: the Redis, Postgres, MySQL,
  MariaDB, SQLite and MongoDB drivers do, and are tested here with many claims
  of one id at once. While the store is down, requests fail: none is let through
  unchecked. An id that the cache loses is forgotten, and its copy let through: use
  a server that does not evict keys when it is full (for Redis,
  `maxmemory-policy noeviction`), and do not clear it.
- **Any other store** is an object with
  `claim(id, ttlMs): boolean | Promise<boolean>`. It must be one step that
  answers `true` once for each id: to look first and write later lets two copies
  through.
- **The visitor's clock counts.** One that is wrong by more than `windowMs` gets
  `EXPIRED`.
- **It is a check on copies, not on people.** A double click makes two requests
  with two ids, and so does a second attempt after an error. For those, put
  [an idempotency key in the body](#encryptedfetchencryptor-options).

`encryptedRoute()` may run twice, with the same decryptor: for all of `/api`
while older clients still send plain requests, and for one route that takes
encrypted ones only. `replay` belongs on the **first**. A copy is then refused
before anything else runs. On the second, whatever is between the two would
answer the copy, such as a check of who is signed in, and that answer is
encrypted.

```ts
import { createCache, redisDriver } from "@bunnery/cache";
import { encryptedRoute, replayStore } from "@bunnery/encryption/http";

const cache = createCache({ driver: redisDriver({ url: Bun.env.REDIS_URL }) });

const replay = { store: replayStore(cache) };

app.use("/api", encryptedRoute(decryptor, { required: false, replay }));
app.use("/api", requireSignIn);
app.post("/api/payments", encryptedRoute(decryptor), pay);
```

## Encrypted WebSocket channels

A channel of `@bunnery/common` declared `encrypted: true` sends nothing in plain
text, in either direction. Each side brings its half:

```ts
// channels.ts, which the server and the browser both import. It holds no key.
import { channelContract } from "@bunnery/contract";
import { z } from "zod";

export const support = channelContract({
  path: "/support/:ticket",
  receives: { say: z.object({ text: z.string() }) },
  sends: { said: z.object({ text: z.string() }) },
  replies: { say: "said" },
  encrypted: true,
});
```

```ts
// server.ts
import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import { createDecryptor } from "@bunnery/encryption/server";
import { support } from "./channels";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });
const chat = defineChannel(support);
const app = new BunHttpAdapter();
app.ws(
  chat.path,
  chat.checks(),
  chat.handler({ say: (ws, { text }) => ({ text }) }, { decryptor }),
);
await app.listen(3000);
```

```ts
// client.ts
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { support } from "./channels";

const api = createClient({ baseUrl: "https://api.example.com" });
const encryptor = createEncryptor({ publicKeys: PUBLIC_KEY });
const ticket = channel(api, support, { params: { ticket: "42" }, encryptor });
const { text } = await ticket.request("say", { text: "my card is 4242" });
```

Everything else is the channel you know: sends, requests, errors, validation,
binary messages, the offline buffer and reconnection.

- **A missing half stops the app**: `handler()` without a `decryptor` and
  `channel()` without an `encryptor` throw a `ConfigError`, and so does a half
  given to a channel that is not encrypted. Neither side ever falls back to
  plain text.
- **Nothing is sent before both sides have the keys.** The client's first frame
  is its hello, and the server's answer proves that it has the private key. That
  costs one more round trip when a connection opens. What you send meanwhile
  waits.
- **Each connection has keys of its own.** After a reconnect, what waited is
  encrypted again for the new one. A hello that somebody copies opens a
  connection on which he can say nothing and read nothing. Neither the host nor the
  port is sealed, so his copy also works at the same path of another server that has
  the key.
- **A frame that was changed, moved, repeated or sent back ends the
  connection**, and so does the first one after a frame that was left out. Your
  handlers see neither it nor anything after it. The client then connects again by
  itself, and [what was lost stays lost](#when-every-message-counts).
- **The path, the query and the subprotocol are sealed and compared**, as a
  request's are. Behind a proxy that changes the path, the option `path` of
  `handler()` says what the client called: `(data) => "/v1" + data.path`, with
  [the same rules](#behind-a-proxy-that-changes-the-path) as for a request.
- **Give it a path of its own when the channel is already in use.** A page that was
  loaded before knows nothing of the encryption, and its first message leaves in
  plain text before the server closes the connection.
- **Keep the handler whole.** `{ ...chat.handler(…), open(ws) { … } }` is fine:
  the time limit for the hello still holds. A `message` of your own in its place
  gets the encrypted frames.
- **Share one encryptor.** Two `channel()` calls with the same URL and the same
  encryptor share a socket; with two encryptors they open two.
- **A generated client knows it**: the AsyncAPI document marks the channel
  `x-bunnery-encryption`, and the descriptor `bun-client generate` writes then
  has `encrypted: true`.
- **In a NestJS app, `@Encrypted()` on a gateway** does the server's half, for the
  same client:
  [encrypted gateways](https://github.com/bunnery/bunnery/blob/develop/packages/nest/README.md#encrypted-gateways).
- **To read the messages while you debug**, give `channel()` an `onExchange`:
  see [Debugging in development](#debugging-in-development).

### Who may connect

A browser sends your cookies with a WebSocket that **another site's page** opens,
and lets that page read the answers: CORS does not apply to it. The encryption
does not stop such a page either, since it can load your public key as anyone can.
So where a cookie says who is there, checking the session is not enough. Check the
`Origin` header too, before the upgrade:

```ts
import type { RouterMiddlewareHandler } from "@bunnery/common";

const pages = ["https://app.example.com"];

/** Refuses a page of another site. A client that is no browser sends no Origin. */
const ownPages: RouterMiddlewareHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (origin === null || pages.includes(origin)) next();
  else res.status(403).send("Not from this site");
};

app.ws(chat.path, ownPages, requireSignIn, chat.checks(), handlers);
```

A hello costs the server a key exchange, before any message. So limit how often one
address may connect as well, as for any route that does work for strangers.

### When every message counts

**Within one connection**, the messages that arrived are the first ones that were
sent, in order and with none missing. **Over a reconnect that is not so.** Somebody
on the way can leave out one message of his choice. The next one then ends the
connection, the client opens another by itself, and what you send after that
arrives. He cannot read what he leaves out, but he can tell messages apart by their
size and time. A lost connection can do the same by accident.

- **For what must arrive, use `request()`**: its reply says that the handler ran.
  Without one, it rejects, and the handler may have run or not.
- **`retry: true` sends it again after a reconnect, so the handler can run twice**:
  somebody who leaves out a reply makes it so. Put an id of your own in the message,
  one for each payment and not for each attempt, and handle each id once.
- **For what you only send, number the messages**, and have the other side notice a
  number that is missing. The last one needs a reply, or a count that comes later.

**You cannot tell a connection that was cut from one that was closed.** Somebody
on the way can end it whenever he likes, with any code.

### Publishing to many

`chat.publish()` encrypts a message once for each subscriber, because each has
other keys. So its cost grows with their number. It reaches this channel's own
sockets on the same server, and answers `-1` when one of them is under
backpressure, `0` when there was nobody, and the bytes sent to all of them
otherwise. A socket whose hello is not accepted yet is left out, also when your
`open` has subscribed it: send it what it missed as it joins.

**`ws.send()`, `ws.publish()` and `server.publish()` go round the encryption.**
What they send leaves in plain text, and the client closes the connection when
it arrives. Use `chat.send()` and `chat.publish()`.

### What stays readable on a channel

- The address, the query, the headers and cookies of the connection, as for
  [a request](#what-stays-readable).
- When a message is sent, in which direction, and its size: a frame is its JSON
  and 17 bytes. Somebody who knows your messages may tell them apart by that.
  Add padding of your own where it matters. Nothing is compressed, because the
  size of compressed text tells more.
- WebSocket's own pings and pongs, and **the close code and its reason**, which
  anyone on the way can also write. Put nothing in a reason that is a secret.
- **Your server's log.** An error that your own handler throws is logged as it is,
  with its message. So is the validation message of a reply that your schema
  refuses: one that repeats the whole value is replaced, but one that quotes a part
  of it is not. Keep what a message held out of both.

The cookies are not sealed either. Somebody on the way can open a connection with
a cookie of his own and pass your hello on, and the server then takes your
messages for his account's. When that matters, send the account's id in a
message, and compare it with the session's.

### How a connection ends

| Code | Reason | Meaning | The client |
|---|---|---|---|
| `1008` | `ENCRYPTION_REQUIRED` | The first frame was text: a client without an encryptor | stops |
| | `MALFORMED`, `DECRYPTION_FAILED`, `POST_QUANTUM_REQUIRED` | The hello was refused, as [a message](#errors) is | stops |
| | `UNKNOWN_KEY` | The server no longer has the key | loads its keys again and tries once more, when a function loads them |
| | `WRONG_ROUTE` | The hello is for another path, query or subprotocol | stops |
| | `HELLO_TIMEOUT` | No hello came within 10 seconds | connects again |
| `1011` | `ENCRYPTION_UNAVAILABLE` | The server could not load its own keys; it logs why, once for each load that failed and at most once in 10 seconds | connects again |
| `4700` | `ENCRYPTION_FAILED` | A frame did not open | connects again |
| | `ANSWER_TIMEOUT` | The server did not answer the hello within 10 seconds | connects again |
| | `KEY_LIMIT` | The keys have protected 2^32 messages or 1 TiB in one direction | connects again |
| | `FRAME_DROPPED` | Too much was waiting for this client, and Bun dropped a message | connects again |
| | `TOO_MUCH_WAITING` | More than 64 MiB were waiting to be decrypted in the client | connects again |
| | `KEY_UNAVAILABLE` | The client could not load the public key, or not within 10 seconds; it logs why | connects again |

- **A client that waits for more than 64 MiB to be encrypted** refuses the next
  message with a `ChannelClosedError`: use `sendWhenReady()` for large amounts.
- **`maxPayloadLength`** of the server counts the encrypted frame: 17 bytes more
  than the message.

## Debugging in development

The network tab of your browser shows encrypted requests as bytes nobody can
read. There is no switch that turns encryption off, because one left off in
production would send plain text and say nothing. There are two ways to read
your traffic instead.

**Keep encryption on, and look at each exchange with `onExchange`.** What is
shipped is then what you test: the replay checks, the size limits, a proxy on
the way. `encryptedFetch()`, `encryptRoutes()` and `channel()` of
@bunnery/client take it:

```ts
const development = process.env.NODE_ENV !== "production";

const secureFetch = encryptedFetch(encryptor, {
  onExchange: development
    ? async ({ request, reply }) =>
        console.debug(request.method, request.url, await request.text(), reply.status, await reply.text())
    : undefined,
});
```

- **`encryptedFetch()` and `encryptRoutes()`** call it with `{ request, reply }`
  once for each reply: the request as it was before it was encrypted, and a copy
  of the reply as the caller gets it, opened. `reply.encrypted` is `false` for an
  error that came in plain text. It is not called when the call throws, and
  `encryptRoutes()` calls it only for the routes it encrypts. The copy holds its
  body until it is read or cancelled, so read it, or leave out a stream that does
  not end.
- **`channel()`** calls it with `{ direction, data }` for each message:
  `"send"` once a message is handed to the socket, `"receive"` before it is
  handled, and `data` as the codec wrote it or reads it, the JSON text of a
  message for a `@bunnery/common` channel. Channels that share a connection are
  each told of every message on it.
- **It changes nothing that is sent**, and is not called when it is not given.
  What it throws, or a promise it returns rejects with, is logged: to the console
  for `encryptedFetch()` and `encryptRoutes()`, to the client's `logger` for
  `channel()`. The exchange goes on.
- **It shows nothing the page does not hold already**: the plain text was there
  before it was encrypted and after it was opened. The network tab still shows
  what was sent, encrypted.

**Or send plain text in development, and accept it there.** The page sends with
plain `fetch` (or leaves `encryptRoutes()` out of the client's `middleware`),
and the server accepts it with `required: false`:

```ts
const production = process.env.NODE_ENV === "production";
app.use("/api", encryptedRoute(decryptor, { required: production }));
```

- **Production keeps `required: true`.** A production build that sends plain text
  then gets a `415` at its first call, instead of leaking quietly.
- **`required: false` while `NODE_ENV` is `production` logs a warning**, once for
  each decryptor, when the middleware is made. It goes to the console, or to the
  route's `logger` when it has one, such as
  `encryptedRoute(decryptor, { required: false, logger: pino() })`. On Nest,
  `@Encrypted({ required: false })` and `EncryptionModule.forRoot({ required:
  false })` warn the same way, as the application starts, through Nest's logger,
  so the one the application set with `app.useLogger()` or `NestFactory.create()`
  gets it.
- **A channel cannot do this.** `encrypted: true` is in the contract both sides
  import, so both sides encrypt it or neither does, and a channel that is not
  encrypted refuses an `encryptor`. Use `onExchange` for a channel.

## Serving the public key

A key built into the app is safer. An installed app may keep one for years,
though, and then a key it loads is easier to replace.
`publicKeys(decryptor)` is a handler that answers the current public key, as
`{ "publicKeys": ["bxp1.…"] }`, for a client that loads it:

```ts
import { publicKeys } from "@bunnery/encryption/http";

app.get("/encryption-keys", publicKeys(decryptor));
```

```ts
const encryptor = createEncryptor({
  publicKeys: async () => {
    const response = await fetch("/encryption-keys");
    return (await response.json()).publicKeys;
  },
});
```

- **Whoever can alter that answer can read everything**, by putting a key of
  their own in it. A CDN in front of both the page and this route can. So this
  protects against what only reads, such as a log.
- It is answered with `Cache-Control: no-cache`, so a replaced key is seen at
  once.
- With several servers, [replace a key](#keys-and-rotation) in two deploys: first add
  the new private key **behind** the old one everywhere, then move it to the
  front. Otherwise a client may get the new key from one server and use it on
  another that does not have it yet.

## Keys and rotation

A key's text holds its kind, its id, its bytes (32 for a private key, and 1,248
for a public one, about 1,700 characters) and a checksum, so a key damaged by a
copy is refused at once.

```text
bxk1.<id>.<base64url>    private
bxp1.<id>.<base64url>    public
```

The id (1 to 32 letters, digits, `_` or `-`) is in every message, in clear, so
the server knows which key to use. `keygen` names a key after the day;
`--id <id>` chooses the name.

`createEncryptor` refuses a private key by its prefix, and so does
`createDecryptor` a public one. `bxk1.` is also what to look for in a secret
scanner.

To replace a key:

1. Add the new private key **in front**:
   `ENCRYPTION_PRIVATE_KEYS=bxk1.new.…,bxk1.old.…`. Deploy the server.
2. Put the new public key in the frontend, and deploy it.
3. When nothing uses the old key, remove it, and restart the server.
   `decryptor.stats()` says when: for each key, its `id`, whether it is
   `current`, how many messages it `opened` in this process, how many of those
   had `postQuantum` protection, and `lastOpenedAt`.

**Removing a key takes a restart**, also when a function loads the keys: it is
asked again for a key that is missing, never to learn that one is gone. For a
stolen key, restart at once. Anyone can still encrypt with an old public key, so
`lastOpenedAt` may keep moving after your own frontend has changed.

Values you **stored** encrypted need their key for as long as you keep them.
Decrypt and encrypt them again before you remove it.

`generateEncryptionKeys({ id? })` does in code what `keygen` does.

## Errors

| Error | `code` or `reason` | Meaning |
|---|---|---|
| `DecryptionError` | `MALFORMED` | Not a message of this format: usually a value sent in plain text |
| | `UNKNOWN_KEY` | Encrypted with a key that is not in the ring: a retired one, or another environment's |
| | `DECRYPTION_FAILED` | Changed on the way, encrypted for another `audience`, or with another key of the same id |
| | `WRONG_PURPOSE` | It opened, and was encrypted for another purpose |
| | `POST_QUANTUM_REQUIRED` | Encrypted with X25519 alone, and the decryptor has `requirePostQuantum` |
| `EncryptionUnsupportedError` | `insecure-context` | The page is not served over HTTPS or from localhost |
| | `algorithm` | The browser is older than X25519 in WebCrypto |
| | `post-quantum` | The browser has no ML-KEM, and the encryptor has `requirePostQuantum` |
| `PlaintextReplyError` | | `encryptedFetch()` or `encryptRoutes()` got a plain reply where an encrypted one belongs; `status` is its status |
| `RangeError` | | `encryptedFetch()` or `encryptRoutes()` got a body over `maxBytes`, and did not send it |
| `TypeError` | | A wrong key, option or value: a mistake in the code |

- **A `DecryptionError` is the sender's error**: answer it with a `400`. Its
  message never holds a key, a value or the reason a decryption failed. From
  `encryptedFetch()`, it is about the reply: one that was changed, cut off, or
  the answer to another request.
- **`encryptedRoute()` answers** with [codes of its own](#encryptedroutedecryptor-options),
  and an encrypted channel closes with [some of its own](#how-a-connection-ends).
- **Nothing falls back to plain text.** When `encrypt()` throws, nothing was
  sent: show the person that their browser cannot be used.

## The message format

For a client in another language, and for a review. Integers are big-endian.

```text
message  "BX" | version 1 | suite | key id length | key id | enc | records
reply    "BX" | version 1 | 128 | response nonce | records
record   u32 length | ciphertext and tag
content  u16 length | JSON head | the body's bytes
head     {"purpose":"card","type":"json"}                  a value: type is "json" or "bytes"
         {"m":"POST","p":"/api/payments","q":"draft=1","t":"application/json","at":1797465600000,"id":"…"}
         {"s":200,"t":"application/json"}                  a reply
```

- **The suite** is HPKE base mode with HKDF-SHA256 and AES-256-GCM, and one of
  two exchanges: `1` is DHKEM(X25519, HKDF-SHA256), whose `enc` is 32 bytes,
  and `2` is MLKEM768-X25519 (KEM id `0x647a`), whose `enc` is 1,120.
- **A key pair** is one 32-byte secret. Each suite's private key is
  HMAC-SHA256 of a label with that secret as the HMAC key:
  `bunnery/encryption/1 mlkem768-x25519` gives suite 2's 32-byte key, and
  `bunnery/encryption/1 x25519` gives suite 1's. The public key is suite 2's
  1,216 bytes, then suite 1's 32.
- **A key's text** is `<kind>.<id>.` and the base64url of its bytes followed by
  their checksum: the CRC-32 (the one zip and PNG use) of `<kind>.<id>.` and the
  bytes. It finds accidents; it proves nothing about who made the key.
- **HPKE's `info`** is `bunnery/encryption/1`, a zero byte, every byte of the
  message before `enc`, then the `audience` in UTF-8.
  A message changed anywhere does not open.
- **The content** is cut into records of 64 KiB, of which only the last may be
  shorter, and none is empty. Record `n` is HPKE's
  message `n`, with one byte of associated data: `1` for the last record, `0`
  for the others. A record cannot be changed, moved, repeated or removed.
- **As text**, a message is unpadded base64url, and each has one spelling.

A whole request is a message too:

- **Where it is.** The message's bytes are the body, with the content type
  `application/vnd.bunnery.encrypted`. A request without a body has the message
  as text in the header `x-bunnery-encryption`. One with both is refused. So is a
  message in the wrong place: one in the header has no `t` and nothing after its
  head, and one in the body has either.
- **Its head** has the method (`m`), the path as it is in the URL, without the
  query (`p`), the query (`q`), and the body's content type (`t`, left out when
  there is none).
- **The query** is the text after the `?`, as the URL has it when it is sent:
  after the URL standard has escaped `é` or a space, and nothing else. The server
  compares it as text, before it is parsed: another order, or `+` for `%20`, is
  another query. No query and a bare `?` are alike, since the `?` is easily lost
  on the way: `q` is then left out. A fragment (`#…`) is never sent or sealed,
  and a request that arrives with one is refused.
- **For a replay check alone**, it has `at`, in milliseconds since 1970, and `id`,
  16 to 64 base64url characters (a client sends 16 random bytes).
- **A head with a `purpose`** is a value's and is refused as a request, and the
  reverse.

A reply is sealed as
[Oblivious HTTP](https://www.rfc-editor.org/rfc/rfc9458#section-4.4) seals its
own, with a key that comes from the request's exchange. So only the client that
sent the request can open it, and it opens as the reply to nothing else:

```text
secret          = HPKE Export("bunnery/encryption/1 response", 32)
response nonce  = 32 random bytes
prk             = HKDF-Extract(salt: enc | response nonce, secret)
key             = HKDF-Expand(prk, "key", 32)
base nonce      = HKDF-Expand(prk, "nonce", 12)
```

- **Record `n`** is AES-256-GCM under the base nonce XOR `n`, with the same byte
  of associated data as a request's: `1` for the last record, `0` for the others.
- **A reply's records may be of any size** up to 64 KiB, so that each piece can
  be sent as it is written. Only the last may be empty, and the whole head is in
  the first. A reader cannot tell the last record by its place, so it tries both
  values of that byte.
- **The head** has the status (`s`), which must be the one the reply arrives with,
  the body's content type (`t`) and its `Content-Disposition` (`d`), each of the
  two left out when there is none. The reply arrives without that last header, and
  a reader ignores one that was added.
- **A reply without a body** (any to a `HEAD`, and a `204`, `205` or `304`) is the
  same bytes with nothing after the head, as base64url in the reply's header
  `x-bunnery-encryption`. It is named in `Access-Control-Expose-Headers`, so that
  a page on another origin can read it. A `101` has none.

A WebSocket channel begins with a message and goes on with frames. Each line is
one WebSocket message, and all of them are binary:

```text
hello    a message whose content is its head alone, at most 64 KiB in all
head     {"c":"/support/42","q":"page=2","sp":"chat.v1"}
answer   "BX" | version 1 | 129 | answer nonce | the server's frame 0
frame    AES-256-GCM ciphertext and tag of: type | data
type     one byte: 0 for text in UTF-8, 1 for bytes, 2 for "accepted"
```

- **The hello** is the client's first frame. Its head has the path (`c`), the query
  (`q`, left out when there is none) and the subprotocol the client asked for
  (`sp`, left out when there is none), written as a request's are. The server
  compares all three. Only a hello's head has a `c`: it is refused as a request or
  a value, and they are refused as a hello.
- **The answer** is the server's first frame. The client sends nothing until it has
  one whose frame 0 opens to the single byte `2`.
- **The keys** come from the hello's exchange and the answer's nonce:

```text
secret          = HPKE Export("bunnery/encryption/1 channel", 32)
answer nonce    = 32 random bytes, new for every connection
prk             = HKDF-Extract(salt: enc | answer nonce, secret)
client key      = HKDF-Expand(prk, "client key", 32)
client nonce    = HKDF-Expand(prk, "client nonce", 12)
server key      = HKDF-Expand(prk, "server key", 32)
server nonce    = HKDF-Expand(prk, "server nonce", 12)
```

- **Frame `n`** of a side is sealed under that side's key, with its nonce XOR `n`
  (big-endian, in the last four bytes) and no associated data. The client's first
  frame after the hello is its frame 0; the server's frame 0 is in the answer, so
  its first message is frame 1. The number is not sent: each side counts.
- **Any frame that does not open under the next number** ends the connection, and so
  does a text frame, or a type other than 0 or 1 after the answer. So do 2^32
  frames, or 2^40 bytes, in one direction.

[`channel.json`](https://github.com/bunnery/bunnery/blob/develop/packages/encryption/__tests__/fixtures/channel.json)
has a whole connection in both suites, byte for byte, to test another
implementation against.

Suite 1 is tested against RFC 9180's test vector on both sides. Suite 2 is tested
against the IETF draft's on the receiving side and for the key schedule: that
vector uses another cipher, and no platform lets the sending side repeat it.
Both suites, and the exports that a reply's and a channel's keys come from, are
tested against `@hpke/core`, another implementation. The channel's vectors were
written by a second implementation of this section.

Oblivious HTTP defines a reply as one message. The records are this package's
choice, and so is the label of the export; they follow the request's own. A
channel's frames and labels are this package's choice too.

## What it exports

| Entry | Names |
|---|---|
| `@bunnery/encryption` | `createEncryptor`, `encryptedFetch`, `DecryptionError`, `EncryptionUnsupportedError`, `PlaintextReplyError`; types `Encryptor`, `EncryptorOptions`, `EncryptedFetchOptions`, `EncryptedExchange`, `EncryptedResponse`, `Encrypted`, `KeySource`, `PurposeOptions`, `DecryptionErrorCode` |
| `@bunnery/encryption/client` | `encryptRoutes`; type `EncryptRoutesOptions` |
| `@bunnery/encryption/server` | `createDecryptor`, `encrypted`, `generateEncryptionKeys`, `DecryptionError`; types `Decryptor`, `DecryptorOptions`, `KeyUsage`, `EncryptedSchema`, `EncryptedFields`, `WithEncrypted`, `EncryptionKeys`, and the shared ones |
| `@bunnery/encryption/http` | `encryptedRoute`, `markEncrypted`, `publicKeys`, `memoryReplayStore`, `replayStore`; types `EncryptedRouteOptions`, `RefusalCode`, `ReplayStore`, `CounterCache` |
| `bunnery-encryption` | the command: `keygen [--id <id>]` |

Runnable examples of each are in
[`examples/encryption`](https://github.com/bunnery/bunnery/tree/develop/examples/encryption):
they send everything through a proxy that records it, and check that the
message is not in what it recorded.

## Browser safety and tree-shaking

- **The main entry and `/client` have no server API.** They import no `node:` or
  `bun:` module and nothing from `/server`, where the private keys are. Never import
  `@bunnery/encryption/server` or `/http` in frontend code.
- **ESM, named exports, no side effects**: `package.json` declares
  `"sideEffects": false`. An app that imports `createEncryptor` alone gains
  about 7.9 kB minified, and one that adds `encryptedFetch` about 13.9 kB (6 kB
  compressed). `encryptRoutes` with them is about 16.1 kB, without @bunnery/client.
  What an encrypted channel needs, 4.1 kB, is loaded when the first one opens,
  and `encryptedFetch()` when a [console](#the-bunneryui-consoles) given the
  encryptor makes its first call. A bundler set not to split its output puts
  them in the app instead.
- **TypeScript source.** The runtime entry is the package's `.ts` source
  (`lib/`), with built declarations in `dts/` for the type checker. Bun runs it
  directly; for a browser, use a bundler that compiles TypeScript from
  `node_modules`, such as `Bun.build` or esbuild.
