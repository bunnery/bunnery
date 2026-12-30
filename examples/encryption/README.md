# `@bunnery/encryption` examples

Runnable examples for
[`@bunnery/encryption`](../../packages/encryption): values, whole requests and
WebSocket channels, encrypted in the page with a public key and decrypted on
the server with the private one.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it).

```bash
cd examples/encryption
bun 01-values/basics.ts            # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 03 07               # only folders 03-* and 07-*
```

No install step: the examples use the workspace packages through the repo's
root `node_modules`, and zod and valibot from the same place. No server and no
setting is needed either: each run makes its own keys.

**A proxy that records.** The examples that send something do it through
[`shared/proxy.ts`](./shared/proxy.ts), which stands where a CDN or a load
balancer does. They send a marker twice, plain and encrypted, and ask the proxy
each time whether it went past: `proxy.saw("marker")` is `true` for the plain
call and `false` for the encrypted one. It also finds a marker that was only
encoded, in base64 for example.

### 01 — Values

| File | Shows |
|---|---|
| [`basics.ts`](./01-values/basics.ts) | `createEncryptor()` and `createDecryptor()`; objects and bytes; another string for the same value each time; a purpose and an audience that do not match; the `code` of a `DecryptionError` for a message that was changed, sent in plain text, or made for another key |
| [`schema.ts`](./01-values/schema.ts) | `encrypted(decryptor, schema, { fields })` under `validate()`, with zod (one field of them nested) and with valibot; a refused value reported by its path and never quoted; a plain string in an encrypted field, which does not compile and is refused; `{ purpose }` for a whole value, without HTTP |

### 02 — Keys

| File | Shows |
|---|---|
| [`keygen.ts`](./02-keys/keygen.ts) | the command `bunnery-encryption keygen --id 2027` and its two lines, `generateEncryptionKeys()`, and a wrong or damaged key refused at start-up without being quoted |
| [`rotation.ts`](./02-keys/rotation.ts) | a key ring with the new key in front; `stats()` saying who still uses the old one; a stored value moved to the new key before the old one goes |
| [`public-key-route.ts`](./02-keys/public-key-route.ts) | `publicKeys(decryptor)`, and a page that loads the key again by itself when the server has another one |
| [`post-quantum.ts`](./02-keys/post-quantum.ts) | both kinds of message, with ML-KEM and without it; `stats()` counting them apart; `requirePostQuantum` on either side |

### 03 — Whole requests

| File | Shows |
|---|---|
| [`basics.ts`](./03-requests/basics.ts) | `encryptedFetch()` and `encryptedRoute()` over handlers that know nothing of them: JSON, a `GET`, a form, bytes; and what stays readable, the query and the headers |
| [`errors.ts`](./03-requests/errors.ts) | a validation error and an error handler's answer, encrypted; `encryptedRoute()`'s own refusals, plain with a `code` (`ENCRYPTION_REQUIRED`, `UNKNOWN_KEY`, `WRONG_ROUTE`); `response.encrypted`; a plain success refused with a `PlaintextReplyError`; a reply that was changed |
| [`streams.ts`](./03-requests/streams.ts) | lines of JSON and server-sent events, opened as they arrive; a stream that was cut off fails where it is read |
| [`migration.ts`](./03-requests/migration.ts) | `required: false` while older pages are open, counting both kinds, and what it gives away meanwhile |
| [`behind-a-proxy.ts`](./03-requests/behind-a-proxy.ts) | the option `path` behind a proxy that changes the path, and one that changes the query too |
| [`middleware-order.ts`](./03-requests/middleware-order.ts) | where `encryptedRoute()` goes among the app's middleware: `cors()` before it answers a preflight (after it, a `415`), a rate limit before it refuses in plain text (after it, the request is opened and the `429` encrypted), `compression()` leaving encrypted replies alone, and `cacheResponse()` after it keeping the plain reply on the server (before it, nothing is cached) |

### 04 — Copies

| File | Shows |
|---|---|
| [`one-process.ts`](./04-replay/one-process.ts) | a copied request that pays twice without `replay`; `memoryReplayStore()` refusing it (`REPLAYED`), and one that is too old (`EXPIRED`); a second click, which needs an idempotency key |
| [`several-processes.ts`](./04-replay/several-processes.ts) | two server processes that share their ids through `replayStore(cache)` on one SQLite file, refusing ten copies sent to both at once; the control with a store for each, where one copy gets through |

### 05 — Files

| File | Shows |
|---|---|
| [`upload.ts`](./05-files/upload.ts) | a form with a file and a field, its name, type and contents all hidden, stored by disk storage as it was; a `Blob` without a form |
| [`limits.ts`](./05-files/limits.ts) | `maxBytes` on the page (a `RangeError`, nothing sent) and on the server (a plain `413`, `TOO_LARGE`), and the form's own `fileSize` (an encrypted answer) |
| [`download.ts`](./05-files/download.ts) | `res.download()` and a `Blob`, whole and with their type; the file's name, which is hidden too; `Range`, which is ignored |

### 06 — The typed client

The shop in `helpers/api.ts` has some routes behind `encryptedRoute()` and one
before it. `helpers/api.gen.ts` is generated from it, and committed:

```bash
bun run gen:client     # write helpers/api.gen.ts again
bun run check:client   # exit 1 when it is stale
```

| File | Shows |
|---|---|
| [`generated.ts`](./06-typed-client/generated.ts) | `encryptRoutes(encryptor, { manifest })`: the manifest's `encrypted: true` deciding which calls are encrypted; a middleware before it that sees plain text; a declared `402` decrypted and typed; an event stream; an older manifest, and an address in place of a route, both refused |
| [`routes.ts`](./06-typed-client/routes.ts) | `encryptRoutes<keyof Routes>(encryptor, { routes })` without a manifest, a misspelt route that does not compile, and the control: a client that encrypts nothing |

### 07 — WebSocket channels

| File | Shows |
|---|---|
| [`channel.ts`](./07-channels/channel.ts) | `encrypted: true` in a channel's contract, the `decryptor` of `handler()` and the `encryptor` of `channel()`; `publish()` to two pages; a page without an encryptor, refused in the types, at start-up and by the server; the AsyncAPI document marking the encrypted channel alone with `x-bunnery-encryption`, and `bun-client generate` writing `encrypted: true` on its descriptor |
| [`close-codes.ts`](./07-channels/close-codes.ts) | how an encrypted channel ends when a key is missing or late, read from the recording proxy: `1008 UNKNOWN_KEY` after the server moved to a new key, the page's `publicKeys` function loading again and the request still answered; `1011 ENCRYPTION_UNAVAILABLE` when the server's keys do not load, logged and retried later; `4700 KEY_UNAVAILABLE` sent by the page when its public key does not load, with the reason in the client's `logger`; `1008 WRONG_ROUTE` behind a proxy that strips `/v1`, fixed by `handler()`'s `path: (data) => "/v1" + data.path`; `1008 HELLO_TIMEOUT` for a socket silent for 10 seconds |
| [`reconnect.ts`](./07-channels/reconnect.ts) | a lost connection: what waited is sent again in order, encrypted for the new one; a message that goes round the encryption, refused by the client |
| [`refusals.ts`](./07-channels/refusals.ts) | what an encrypted channel refuses at start-up, word for word: a `decryptor`, an `encryptor` or a `fallback` in the declaration and a non-boolean `encrypted` (`TypeError`s); `handler()` without its `decryptor` and `channel()` without its `encryptor`, or either half on a channel that is not encrypted (`ConfigError`s); `typedDataChannel()` over an encrypted contract; reading `meta.envelope`, as a version that cannot encrypt does |

### 08 — The jobs API's live events

Read with `connectJobsLive({ url, encryptor })` of `@bunnery/jobs/api/contract`,
the jobs console's own client, against `createJobsApi`'s
`websocket.encryption` (helper: [`helpers/jobs.ts`](./08-jobs-live/helpers/jobs.ts)).

| File | Shows |
|---|---|
| [`connect.ts`](./08-jobs-live/connect.ts) | an encrypted client reading a failure's error, and the proxy reading none of it; the plain twin, read in full |
| [`refusals.ts`](./08-jobs-live/refusals.ts) | a plain client refused at the upgrade by an encrypted-only socket, and let in by `allowPlain`; refused for another key (`UNKNOWN_KEY`), another `audience` (`DECRYPTION_FAILED`) and without ML-KEM under `requirePostQuantum` (`POST_QUANTUM_REQUIRED`), each `encryption-refused` |
| [`tampering.ts`](./08-jobs-live/tampering.ts) | a message changed on the way, to the server and to the client: `4700` `ENCRYPTION_FAILED`, a new connection with new keys, every event once; with `replay: false`, a `resume-expired` gap |
| [`unavailable.ts`](./08-jobs-live/unavailable.ts) | a key source that fails: `1011` `ENCRYPTION_UNAVAILABLE`, the client refused after `maxRefusedRetries`, and one that keeps trying connecting once the keys load |
| [`behind-a-proxy.ts`](./08-jobs-live/behind-a-proxy.ts) | a proxy that rewrites the path: `WRONG_ROUTE` without the server's `websocket.encryption.path`, live with it; a client past the proxy with `sealedPath`, and its control |
| [`cli-tail.ts`](./08-jobs-live/cli-tail.ts) | an ops command tailing a queue's failures: `createSocket` sending a bearer token, a state line from `onChange`, and a wrong token refused |

### 09 — The management APIs' documents

`createJobsApi({ encrypted })` and `createSecurityApi({ encrypted })`, for an
API behind an `encryptedRoute()` the app puts in front of it, which the API's
own OpenAPI document cannot see. The docs viewer over such a document, in
Chrome, is [`examples/ui/docs/05-served/management-api.ts`](../ui/docs/05-served/management-api.ts).

| File | Shows |
|---|---|
| [`management-apis.ts`](./09-api-documents/management-apis.ts) | the jobs API behind an app-level `encryptedRoute()`: its document, read encrypted, marks nothing without the option (the control) and every operation `x-bunnery-encryption` with `encrypted: true`; the security API with `encrypted: { paths: ["/bans", "/bans/{id}"] }` and `encryptedRoute()` in front of `/bans` alone: only those operations marked, an unmarked one answered plain, a marked one refused plain (`415`) and answered encrypted; `ConfigError` when the API is made for an empty list, a path the document does not have, a path written with `basePath`, and an operation it does not have |

A NestJS application is in
[`examples/nest/16-encryption`](../nest/16-encryption), and a page to try it on
by hand in the [playground](../../playground).

## Checking the examples

```bash
bun scripts/typecheck.ts        # from the repo root — includes examples/encryption
cd examples/encryption
bun run lint                    # the packages' lint rules, minus no-console
bun run format:check            # bun fmt --check
bun run check:client            # the generated client is not stale
bun run-all.ts                  # run them all
```
