# A public client for the jobs live socket (#1299) — plan

Status: **approved 2026-12-25, with the user's changes (§0); being built**
for 4.4.0, on the batch-2 tree (`wip/combined-2`). Written against `develop`
at `da5ec430`. A follow-up of the encryption plan's §16.3 (E11, the jobs
console's live feed), so it sits in this folder.

## 0. The user's decisions (2026-12-25)

These override the proposal below where they differ; the sections below
were updated to match.

| # | Decision |
|---|---|
| D1 | **The client lives inside `@bunnery/jobs/api/contract`**, the existing browser-safe entry, as the issue proposed (Q3), not in a new `./api/live` subpath. It stays tree-shakable: the jobs console and every other importer of `api/contract` carry none of the client unless they import it, proved by the treeShaking and budget tests (§5, §13), and the entry stays browser-safe. |
| D2 | **The names of §11 are approved** (Q4): `connectJobsLive`; `JobsLive`, `JobsLiveOptions`, `JobsLiveSubscription`, `JobsLiveHandlers`, `JobsLiveSnapshot`, `JobsLiveState`, `JobsLiveReason`, `JobsLiveEncryptor`, `JobsLiveSocket`; `jobsLiveChannels`, `jobsLiveUrl`; `JOBS_API_WS_CLOSE.ENCRYPTION_BROKEN` (`4700`) and `ENCRYPTION_UNAVAILABLE` (`1011`). The subpath name is moot (D1). |
| D3 | **In 4.4.0** (Q5, Q6, Q7, Q9): the console moved onto the public client, in its own PR after the client; `createSocket`; `sealedPath`; `reason` codes in `snapshot()`. |
| D4 | **The three extras of Q8 are in 4.4.0 too**: an async iterator over the events, a resume across a restart of the process, and a Nest `BunJobsLiveModule`. Their names and shapes are **not approved yet**: they are designed (§19), sent to the user, and built only once approved, each as its own part after the core. |
| D5 | **Not in 4.4.0** (Q1, Q2): shape 2, a public `encryptedWebSocket` in @bunnery/encryption. |

## Contents

- [0. The user's decisions](#0-the-users-decisions-2026-12-25)
- [1. The problem](#1-the-problem)
- [2. What exists today](#2-what-exists-today)
- [3. The recommendation](#3-the-recommendation)
- [4. The API](#4-the-api)
- [5. Where it lives](#5-where-it-lives)
- [6. What changes in @bunnery/encryption](#6-what-changes-in-bunneryencryption)
- [7. The jobs console moves onto it](#7-the-jobs-console-moves-onto-it)
- [8. NestJS](#8-nestjs)
- [9. The wire format](#9-the-wire-format)
- [10. Threat model](#10-threat-model)
- [11. Names needing approval](#11-names-needing-approval)
- [12. Open questions](#12-open-questions)
- [13. Tests](#13-tests)
- [14. Examples, one per use case](#14-examples-one-per-use-case)
- [15. Docs, site, skill](#15-docs-site-skill)
- [16. JIT and AOT](#16-jit-and-aot)
- [17. PRs in order](#17-prs-in-order)
- [18. Risks](#18-risks)
- [19. The extras (D4)](#19-the-extras-d4)

## 1. The problem

`createJobsApi({ websocket: { encryption: { decryptor } } })` serves the live
socket under `bun-jobs.v1.encrypted`, and refuses a plain client at the
upgrade (`400 UNSUPPORTED_SUBPROTOCOL`) unless `allowPlain`. Only
@bunnery/ui's jobs console can complete the encrypted hello, through the
encryptor's internal `"~channel"` member. So an ops CLI, a service that
reacts to failures, or another UI cannot read the encrypted live events, and
an app cannot test the close codes or `path` from its own suite. Its only
ways round are an internal member or `allowPlain: true`, which gives up the
protection.

Two things in the issue are not quite right, and the plan corrects them:

- Channel names are `queue/emails`, not `queue:emails`.
- Behind a proxy that rewrites the path, **the client needs nothing**. It
  seals the address it called, and the server's `websocket.encryption.path`
  is that address. A client option is needed only for a client that reaches
  the API **by another route** than the one the server was told, such as a
  CLI connecting straight to an internal address past the proxy (§4,
  `sealedPath`).

## 2. What exists today

Read on `da5ec430`:

- **@bunnery/ui `app/jobs/live/client.ts`** (1,322 lines): `LiveClient`, a
  framework-free client of the `bun-jobs.v1` protocol. It refcounts channels
  and merges event filters (the server does neither), chunks frames at 256
  channels, de-duplicates by a bounded set of `seq`s, resumes with
  `{ epoch, afterSeq }` after a drop (including a resume split over several
  frames, @bunnery/jobs #55), watches the heartbeat, backs off with jitter,
  keeps a send budget under the server's rate limit, and gives up after
  repeated refusals or policy closes. Its socket is injectable
  (`LiveSocketConstructor`), as are its timers and randomness, which its
  932-line unit test and the HandleLedger leak tests use.
- **@bunnery/ui `app/jobs/live/encrypted.ts`** (89 lines): turns an
  encryptor's `"~channel"` opener into a `LiveSocketConstructor`. It loads
  the opener at the first connection and again after a failed load. It
  offers only `bun-jobs.v1.encrypted`, never plain.
- **@bunnery/jobs `lib/api/ws/attach.ts`**: the server. With `encryption`
  it runs @bunnery/common's internal `secureSockets()`: the first binary
  message is the hello, the session starts once it is accepted, and every
  frame after it is sealed. Close codes are the channel ones: `1008` refused
  (with a code as reason: `MALFORMED`, `UNKNOWN_KEY`, `DECRYPTION_FAILED`,
  `POST_QUANTUM_REQUIRED`, `WRONG_ROUTE`, `HELLO_TIMEOUT`,
  `ENCRYPTION_REQUIRED`), `4700` broken (`ENCRYPTION_FAILED`,
  `FRAME_DROPPED`, `KEY_LIMIT`), `1011` `ENCRYPTION_UNAVAILABLE`. Beside
  them the protocol's own `JOBS_API_WS_CLOSE`: `1000`, `1001`, `1003`,
  `1008` "rate limit exceeded", `1009`, `4008`, `4401`. So `1008` means two
  things, told apart by the reason and by whether the hello was answered.
- **@bunnery/jobs `./api/contract`**: constants and types only (and
  `encodeJobId`), browser-safe, `JOBS_API_WS_ENCRYPTED_SUBPROTOCOL` among
  them. No client.
- **@bunnery/encryption**: `createEncryptor()` returns `encrypt`, and the
  internal `"~channel"` and `"~fetch"`. `"~channel"` loads `lib/channel.ts`
  and returns `(url, protocols) => ChannelSocket`. The opener seals
  `new URL(url)`'s path, query and `protocols.join()` into the hello
  (`sealHello`), makes `new WebSocket(url, protocols)` itself, retries once
  with a reloaded key after `1008 UNKNOWN_KEY`, closes `4700` for a frame
  that does not open, an answer that takes over 10 s, or over 64 MiB waiting
  to be opened.
- **@bunnery/client `channel()`**: takes an `encryptor`, typed structurally
  (`ChannelEncryptor`, `"~channel"` alone), only for a `channelContract`.
  The jobs socket has no contract, so it cannot use it.

Nothing imports @bunnery/encryption to use an encryptor: @bunnery/client and
@bunnery/ui type it by its `"~channel"` shape, and @bunnery/jobs has it as a
devDependency only. The plan keeps that.

**The batch-2 tree** (`wip/combined-2`, lands first) changes none of these
files. It adds a second internal caller of `"~channel"`: O9's
`app/kit/servedEncryptor.ts` wraps `"~channel"` for a served page
(`jobsUi({ encryption })`), and returns the opener the package gives, so an
extra argument passes through it unchanged. Its other changes in the area
(the remote-executor constants, `exposeEndpoints`) do not touch the socket.

## 3. The recommendation

**The issue's shape 1, inside the browser-safe entry
`@bunnery/jobs/api/contract` (D1), made from the console's `LiveClient`
moved out of @bunnery/ui, and the console moved onto it. Not shape 2 for
now.**

- The hard part is not the encryption, which `"~channel"` already does. It
  is the protocol: refcounting, merged filters, resume after a drop and
  after a split resume, de-duplication, heartbeats, backoff, the send
  budget, and what each close code means. The console has all of it, tested
  for months. Shape 2 alone (a public encrypted socket) would leave every
  app to write that again, and get #55 wrong again.
- One implementation: the console and every app run the same client, so a
  fix lands once.
- Plain and encrypted are one client: with an `encryptor` it is encrypted,
  without one plain. It never falls back.
- Shape 2 waits (§12, Q2): there is no public server half for an arbitrary
  socket (the server halves are @bunnery/common's channels, @bunnery/nest's
  gateways and @bunnery/jobs, all on an internal `secureSockets()`), the
  package is still a preview awaiting its outside review, and a socket that
  is `WebSocket`-like but not a `WebSocket` (connecting until the server
  answers, no `binaryType`, no `addEventListener`) invites misuse.

## 4. The API

```ts
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { createEncryptor } from "@bunnery/encryption";

const live = connectJobsLive({
  url: "wss://ops.example.com/admin/jobs-api/ws",
  encryptor: createEncryptor({ publicKeys: PUBLIC_KEY }), // without it: plain
  // A CLI's credentials, for the API's `authorize` (Bun's WebSocket takes headers):
  createSocket: (url, protocols) =>
    new WebSocket(url, { protocols, headers: { authorization: `Bearer ${token}` } }),
});

const failures = live.subscribe([jobsLiveChannels.queue("emails")], {
  events: ["failed", "dead"],
  onEvent: (event) => console.log(event.type, event.jobId),
  onGap: (gap) => refetchOverHttp(gap), // events may have been missed
  onRejected: (rejected) => console.warn(rejected),
});

live.onChange((snapshot) => {
  if (snapshot.state === "refused") console.error(snapshot.reason, snapshot.detail);
});

failures.unsubscribe();
live.close();
```

### `connectJobsLive(options): JobsLive`

Connects at once and keeps reconnecting until `close()`. Throws a
`TypeError`, before connecting, for a `url` that is not `ws:`, `wss:`,
`http:` or `https:` (the last two are turned into the first two), an
`encryptor` without `"~channel"`, a `sealedPath` that does not start with
`/`, and a `sealedPath` without an `encryptor`.

### `JobsLiveOptions`

| Option | Description (as its JSDoc would say) |
|---|---|
| `url` | The socket's address: `ws(s)://host/<basePath><websocket.path>`, or a function that gives it at each attempt. `jobsLiveUrl()` builds it from `/meta`. |
| `encryptor?` | Encrypts every message both ways: what `createEncryptor()` of `@bunnery/encryption` returns. The client then offers only `bun-jobs.v1.encrypted` and never connects in plain text. Default: none, a plain connection offering `bun-jobs.v1`. |
| `sealedPath?` | The path, and after a `?` the query, this client seals into its first message, when it is not the URL's own. Set it to the server's `websocket.encryption.path` when this client reaches the API by another route than the one the server was told, such as straight to an internal address. Not needed behind a proxy that rewrites the path. Default: the URL's path and query. Needs an `encryptor`. |
| `createSocket?` | Makes the WebSocket underneath, given the URL and the subprotocols to offer, for headers the server's `authorize` reads or a test's fake. Pass `protocols` on unchanged: an encrypted client seals them. Default: `new WebSocket(url, protocols)`. |
| `reconnect?` | `false` ends the client at the first close; otherwise `{ initialMs?, maxMs?, stableAfterMs? }`: the first delay before jitter (500), the longest (30 000), and how long a connection must stay up before its counts of refusals and policy closes reset (60 000). The shape of `channel()`'s `reconnect` in @bunnery/client. |
| `maxRefusedRetries?` | Attempts after a connection that never opened, before the first one ever did, before it gives up as `refused`. A browser cannot see why an upgrade was refused. Default: 2. |
| `maxPolicyRetries?` | Reconnects after `1003`, `1008` or `1009` before it gives up. Default: 3. |
| `heartbeatMs?`, `heartbeatSlackMs?`, `pingIntervalMs?` | The heartbeat expected before `hello` says (25 000), the slack on top of two (5 000), and with heartbeats off the idle time before a `ping` (25 000). |
| `messagesPerSecond?` | The client's own send budget, under the server's `messagesPerSecond` (20 by default). Lower it with the server's. Default: 10. |
| `onAuthFailure?` | Told `401` for a `4401` close and the status of each `401`/`403` refusal in an ack or `error` frame. Default: nothing. |

The console's `seenLimit`, `maxFrameChars` and `rateLimitPauseMs` stay
internal: they follow the server's limits, not an app's choice.

### `JobsLive`

| Member | What it does |
|---|---|
| `subscribe(channels, handlers)` | Holds channels until `unsubscribe()`. `handlers`: `events?` (only these types), `onEvent?`, `onGap?`, `onRejected?`. Two holds on one channel share one server subscription with merged filters; each gets each event once. Returns a `JobsLiveSubscription`: `update(channels, handlers)`, `unsubscribe()`, `rejected()`. |
| `snapshot()` | A `JobsLiveSnapshot`, a new object only when something changed (so it suits React's `useSyncExternalStore`): `state`, `reason`, `detail`, `lastEventAt`, `lastClose` (`{ code, reason }` of the last close, as it arrived). |
| `onChange(listener)` | Called after each snapshot change; returns the function that stops it. |
| `sessionId` | The server's id for the current connection, from its `hello`. |
| `close()` | Closes the socket and stops reconnecting. Subscriptions stay registered. |
| `open()` | Connects again after `close()` or a refusal, with the subscriptions it holds. |

`state` is `"connecting" | "live" | "reconnecting" | "refused" | "closed"`.
`reason` is a code, so an app or a localised UI can word it: `"closed"`,
`"no-websocket"`, `"refused"` (an upgrade refused: signed out, a missing
`events.connect`, a plain client on an encrypted-only socket),
`"encryption-refused"` (`1008` before the answer: `lastClose.reason` says
which), `"encryption-broken"` (`4700`: it reconnects, with new keys),
`"encryption-unavailable"` (`1011`, or the encryption code would not load),
`"policy"`, `"unauthorized"`, `"slow-consumer"`, `"going-away"`,
`"heartbeat-lost"`, `"events-unavailable"`, `"dropped"`. `detail` is the
English sentence the console shows today.

### Helpers

- **`jobsLiveChannels`**: the console's `liveChannels` moved: `all`,
  `queues`, `runners`, `workers`, `queue(name)`, `job(queue, id)` (with
  `encodeJobId`), `runner(name)`, `queueWorkers(queue)`.
- **`jobsLiveUrl(websocket, apiUrl)`**: the console's `liveSocketUrl`
  moved, from `/meta`'s `websocket` (`path`, `port`) and the API's address.
- **Two keys on `JOBS_API_WS_CLOSE`**: `ENCRYPTION_BROKEN: 4700` and
  `ENCRYPTION_UNAVAILABLE: 1011`, so a reader names them instead of numbers.
  The refused hello stays `POLICY` (`1008`), with its reason.

### Close handling, reconnect, resume, backpressure

All of it is the console's behaviour today, unchanged:

- **Reconnect**: exponential, half-jittered; `1001`, `4008`, `4700`, a lost
  heartbeat and a drop reconnect; `4401` refuses at once; policy closes and
  never-opened connections count towards their limits.
- **Resume**: within one process, after a drop, from the last `seq`, and a
  `gap` to the holders when the server cannot replay or the epoch changed.
  Not across a restart of the process (§12, Q8).
- **Backpressure**: the server closes a reader that falls behind with
  `4008` after one `gap`. The client sends only small control frames, under
  its own budget. Opening frames is sequential; past 64 MiB waiting, the
  encrypted socket ends with `4700` and the client reconnects and resumes.
  `onEvent` runs on the client's path, so a slow one slows every holder: the
  README says to queue heavy work.

## 5. Where it lives

**Inside `@bunnery/jobs/api/contract`** (D1), with its
`./lib/api/contract` spelling. No new `exports` key. The files are in
`packages/jobs/lib/api/contract/live/`, with no `index.ts` there (a
directory with one needs an `exports` key of its own):

- `client.ts`: `LiveClient`, moved from @bunnery/ui, importing the
  contract's sibling files (`../constants`, `../types`, `../ws`);
- `encrypted.ts`: the encryptor adapter, moved;
- `channels.ts`, `url.ts`: the helpers;
- `connect.ts`: `connectJobsLive` and the public types over `LiveClient`.

`api/contract/index.ts` gains named re-exports of the values
(`export { connectJobsLive } from "./live/connect"`, and the two helpers)
and `export type` of the types. The contract's module comment changes from
"constants and types" to "constants, types, and a client of the live
socket".

- **Tree-shakable** (D1): the live files have no effect at load (no
  top-level code but constant tables and functions), and @bunnery/jobs'
  `sideEffects` list does not name them, so a bundle that imports only
  constants or types from `api/contract` drops the client. The proof is
  `treeShaking.test.ts` (a constants-only app carries no client marker; a
  client app carries it; the control with `sideEffects` removed must keep
  it), and @bunnery/ui's `budget.test.ts` re-measured with the console
  still on its own copy (L2) must not move.
- **The server never imports the contract's index** (it imports
  `./constants` and `./ws` files directly), so Bun at run time, which does
  not tree-shake, loads none of the client in a server. A test walks the
  server's import graph and fails if it reaches `contract/live/`.
- **Browser-safe**: the live files import only `../*` contract siblings. No
  `node:*`, `bun`, driver or @bunnery/common. The existing
  `browser` consumer-check rows for `api/contract` cover it.
- **No peer**: the encryptor is typed by its shape (`JobsLiveEncryptor`, its
  `"~channel"` alone), as in @bunnery/client and @bunnery/ui, so a plain
  client installs nothing more, and @bunnery/encryption stays a
  devDependency of @bunnery/jobs. A type test holds the real `Encryptor`
  assignable to it.
- **`sideEffects`**: @bunnery/jobs' list is unchanged.
- **Bun and Node**: it runs wherever a `WebSocket` global and WebCrypto exist
  (browsers, Bun, Node 22). On Node, `createSocket` with headers relies on
  undici's `WebSocket` taking `{ protocols, headers }`: untested here, and
  said so in the README.

## 6. What changes in @bunnery/encryption

Only the internal opener. `"~channel"` keeps its name and its first two
arguments, and its opener takes an optional third:

```ts
(url: string, protocols: readonly string[], options?: {
  address?: string;                 // sealed instead of the URL's path and query
  socket?: (url: string, protocols: string[]) => WebSocket; // for both connections, the UNKNOWN_KEY retry included
}) => ChannelSocket
```

The opener carries a marker (`"~options": true`) so that the jobs client,
given `sealedPath` or `createSocket` and an encryptor too old for them,
refuses with `encryption-unavailable` and a detail that says to update
@bunnery/encryption, instead of being refused later for the wrong address,
or connecting without the app's headers. Without either option, an encryptor
of 4.2 or 4.3 still works.

`"~channel"`'s JSDoc names its callers (`channel()` and
`connectJobsLive()` of `@bunnery/jobs/api/contract`) and stays "nothing for an app to call". The
outside review's brief (`outside-review.md`) gains a line on the two
options.

## 7. The jobs console moves onto it

Recommended (§12, Q5), in the PR after the client:

- @bunnery/ui deletes `app/jobs/live/client.ts`, `encrypted.ts` and the
  `liveChannels`/`liveSocketUrl` helpers, and imports them from
  `@bunnery/jobs/api/contract`.
  `LiveProvider` and the hooks in `live.ts` stay, over `subscribe`,
  `snapshot` and `onChange`.
- Its tests' seams stay: the socket through `createSocket`, timers and
  randomness through an internal `"~internals"` option on the same options
  object (named as such, JSDoc "for tests, not for apps", kept out of the
  README), so the HandleLedger leak tests and the fake-timer unit tests keep
  working. The 932-line unit test moves to @bunnery/jobs with the code; the
  UI keeps its hook, provider, auth-failure, leak and e2e tests.
- The console's status text reads `reason` and keeps today's English
  `detail`, so a later localisation needs no client change.
- @bunnery/ui's optional peer on @bunnery/jobs is `workspace:^`, published as
  `^4.4.0` with the lockstep versions, so a console of 4.4.0 never meets a
  jobs package without the entry. `budget.test.ts` is re-measured: the code
  moves, it does not grow. `entryIsolation.test.ts` needs no new row: the
  jobs app already reaches `@bunnery/jobs/api/contract`.
- O9's served page (batch 2) needs no change: `servedEncryptor` hands the
  opener through.

## 8. NestJS

No Nest code. The server side already works: `BunJobsApiModule` passes
`websocket.encryption` to `createJobsApi`
(`packages/nest/__tests__/jobsApiEncrypted.nest.test.ts`). A Nest service
that reacts to live events uses `connectJobsLive` in a provider, opened in
`onApplicationBootstrap` and closed in `onModuleDestroy`; the example (§14)
shows it, one role per file. A `BunJobsLiveModule` is in 4.4.0 (D4), its
shape to be approved first (§19).

## 9. The wire format

- **No change to `format.ts` or `channelFormat.ts`, and no new version
  byte.** `sealedPath` changes the value of the hello's `c` and `q`, which
  already mean "the path and query the client called"; `createSocket`
  changes nothing on the wire. The published channel vectors
  (`__tests__/fixtures/channel.json`) must still pass byte for byte, which is
  the proof.
- **No change to `bun-jobs.v1`** or to the server. The new close-code keys
  name values the server already sends.

## 10. Threat model

What sits between the client and the server (a CDN, a TLS-terminating proxy,
a gateway) can read, change, drop, reorder, replay and forge anything not
sealed.

| Attack | What happens |
|---|---|
| **Read** the events | Every frame is sealed under keys of that connection. The address, the subprotocol, the upgrade headers (and so a CLI's bearer token) and the close frames stay readable, as on any encrypted channel: the README says so. |
| **Change, drop, reorder or repeat** a frame | It does not open under the next number: `4700`, and nothing after it is delivered. The client reconnects with new keys and resumes; a `gap` covers what the server cannot replay. A chosen message can be removed this way, at the price of a visible reconnect: events are invalidation hints, and HTTP is the source of truth. |
| **Lead the hello elsewhere** (another route, query or subprotocol) | Sealed and compared: `1008 WRONG_ROUTE`. `sealedPath` does not weaken it: it is the honest client choosing what it seals, and nobody on the way can change it. |
| **Replay** a recorded hello | The server answers with 32 fresh random bytes, so the replayer gets a connection it can neither read nor speak on. No replay store is needed. |
| **Downgrade to plain** | With an `encryptor` the client offers only the encrypted subprotocol and never sends plain text: a proxy that strips the subprotocol gets the upgrade refused (`400`) or the hello closed `1003`; one that answers in the server's place cannot produce the sealed "accepted" frame. Test with a negative control (§13). The server refuses plain clients unless `allowPlain`; with it, whoever holds a session's credentials (a TLS-terminating proxy does) can open a plain connection of their own: the README says to keep `allowPlain` for a migration only. |
| **Forge a close frame** | Close frames are not authenticated. A forged `1008` or `4401` can stop the client, which is no more than dropping the traffic does. A forged `UNKNOWN_KEY` makes the encryptor reload its key once, from the app's own `publicKeys` source: a key built into the app cannot be swapped this way, one fetched over the same path can, as the encryption README already says. The client adds no new reaction to a close. |
| **Learn something from errors** | Close reasons are fixed codes, never an error's text. `detail`, `reason`, thrown errors and logs never carry a frame's content (`leaks.test`). |

There is no forward secrecy against the server's private key, as for every
message of the package.

## 11. Names needing approval

New public names, **approved 2026-12-25** (D2):

- ~~the subpath `@bunnery/jobs/api/live`~~: dropped, the client is in
  `./api/contract` (D1);
- **`connectJobsLive`**, and the types **`JobsLive`**, **`JobsLiveOptions`**,
  **`JobsLiveSubscription`**, **`JobsLiveHandlers`**, **`JobsLiveSnapshot`**,
  **`JobsLiveState`**, **`JobsLiveReason`**, **`JobsLiveEncryptor`**,
  **`JobsLiveSocket`** (what `createSocket` returns);
- the options **`sealedPath`** and **`createSocket`** (the rest are the
  console's, renamed only where the table says);
- **`jobsLiveChannels`** and **`jobsLiveUrl`**;
- **`JOBS_API_WS_CLOSE.ENCRYPTION_BROKEN`** (`4700`) and
  **`JOBS_API_WS_CLOSE.ENCRYPTION_UNAVAILABLE`** (`1011`).

Internal, not public: the opener's third argument and marker (§6), the
`"~internals"` option (§7).

## 12. Open questions

| # | Question | Recommendation |
|---|---|---|
| Q1 | Which shape: a jobs live client (1), a public encrypted socket in @bunnery/encryption (2), or both? | **1 only**, as §3. **Decided as recommended** (D5). |
| Q2 | Add shape 2 (`encryptedWebSocket(encryptor, url, protocols)`) later? | **Not in 4.4.0.** Revisit with a public server half for an arbitrary socket, after the outside review. **Decided as recommended** (D5). |
| Q3 | A new subpath, or inside `./api/contract` as the issue proposed? | Recommended `@bunnery/jobs/api/live`. **Decided: inside `./api/contract`** (D1). |
| Q4 | The names of §11? | **Approve them.** `connectJobsLive` is the issue's own name. **Decided as recommended** (D2). |
| Q5 | Move the jobs console onto the public client in 4.4.0, so there is one implementation? | **Yes**, in its own PR after the client (§7). **Decided as recommended** (D3). |
| Q6 | Add `sealedPath`? | **Yes.** Small, and the only way a client on another route than the browser's is let in. **Decided as recommended** (D3). |
| Q7 | Add `createSocket`? | **Yes.** Without it a CLI or a service cannot send the credentials the API's `authorize` reads, since the opener makes its own `WebSocket`. **Decided as recommended** (D3). |
| Q8 | Also an async iterator (`for await (const event of live.events(channel))`), a resume across a restart of the process (`resumeFrom`, `position()`), or a Nest `BunJobsLiveModule`? | Recommended none now. **Decided: all three in 4.4.0** (D4), shapes to be approved (§19). |
| Q9 | `reason` codes beside the English `detail`? | **Yes**, so apps and a localised console word them. **Decided as recommended** (D3). |

## 13. Tests

Every check below has a negative control that must fail.

**@bunnery/encryption (L1)**

- `channel.test.ts`: `address` is sealed (a server with `path` accepts it;
  without the option it is refused `WRONG_ROUTE`); `socket` makes both
  connections, the `UNKNOWN_KEY` retry included, and its headers reach the
  server (Bun); `protocols` changed by a factory is refused (sealed
  mismatch); the marker is present.
- `channelVectors.test.ts` passes unchanged (no format change).
- `leaks.test.ts` and `channelLeaks.test.ts` unchanged and green.

**@bunnery/jobs (L2)**

- `__tests__/api/live/client.test.ts`: the console's unit test, moved, on a
  fake socket and fake timers.
- `__tests__/api/live/connect.test.ts`, against a real `createJobsApi` on
  port 0: plain round trip; encrypted round trip; **a plain client refused**
  by an encrypted-only socket (`refused`), and let in with `allowPlain`;
  **never plain with an encryptor** (every frame both ways binary, none
  parses as JSON; control: a client that falls back must fail it);
  `encryption-refused` for another key, another audience and
  `POST_QUANTUM_REQUIRED`; **`4700`** from a tampering proxy that flips one
  byte, then a reconnect with resume and a `gap` when replay is off;
  **`1011`** from a key source that throws; `1001` on `api.close()`; `4008`
  from a reader that stops; `1008` rate limit; `1009`; `4401`'s
  `onAuthFailure`; **`path` behind a rewriting proxy** with no client option;
  **`sealedPath`** for a client past the proxy (control: without it,
  `WRONG_ROUTE`); `createSocket` headers reaching `authorize` (control:
  without them, `refused`); an old encryptor without the marker refused
  with `sealedPath`; the `TypeError`s of §4.
- `__tests__/api/live/leaks.test.ts`: a marker in a job's data and error,
  sent through the recording proxy, in production mode with a test logger:
  absent from the wire, from `detail`, `reason`, `lastClose`, thrown errors
  and the log. Control: the same run plain, where the proxy must see it.
- `__tests__/api/live/live.type-test.ts`: the real `Encryptor` is a
  `JobsLiveEncryptor`, an object without `"~channel"` is not; handlers'
  events are typed from `EVENT_TYPES`.
- `__tests__/api/live/bundle.test.ts` (like `remote-protocol-bundle.test.ts`):
  `api/contract` built for the browser with the client imported has no
  `node:`/`bun:` specifier or server marker, with a planted one as control.
- `treeShaking.test.ts` (D1): an app importing `JOBS_API_WS_SUBPROTOCOL` from
  `./api/contract` carries none of the client (a marker string of
  `client.ts` absent, and its bytes under the bound measured before the
  client existed); an app importing `connectJobsLive` carries it, under its
  own measured bound, and no @bunnery/encryption code; with `sideEffects`
  removed from a copy, the constants-only app must grow (the control).
- A server import-graph walk: `createJobsApi`'s graph never reaches
  `lib/api/contract/live/` (control: a planted import does).
- `packaging.test.ts`: unchanged shape (no new key).
- `consumer-check.json`: the existing `@bunnery/jobs/api/contract` and
  `./lib/api/contract` rows list the new values and types, with a probe that
  each is not `any` (with a structural encryptor, so the consumer needs no
  @bunnery/encryption).
- `messages.test.ts` covers the new runtime strings (no plan citations).
- `api-ws-encrypted.test.ts` moves off `"~channel"` onto the public client
  where it tests behaviour, and keeps one raw case for the server alone.

**@bunnery/ui (L3)**: the hook, provider, auth-failure, unmount-leak and
`encryptedMount.e2e` tests green on the moved client;
`entryIsolation.test.ts` unchanged (the jobs app already reaches
`@bunnery/jobs/api/contract`); `budget.test.ts` re-measured; serial `--randomize` seeds, varied and
printed.

**Gates**: both Buns for the focused runs; the coordinator runs the full
suites, the jobs seeded run, the examples, the 11.2.7 Nest column (a
`createJobsApi` option is not changed, but the Nest encrypted test is run)
and consumer-check for jobs, encryption and ui once, on the combined tree.

## 14. Examples, one per use case

The encrypted ones beside their plain twin, with the recording proxy, as the
encryption examples do. Each asserts what it shows.

| Use case | Example |
|---|---|
| Plain client: subscribe, filter, unsubscribe, close | `examples/jobs/11-management-api/live-client.ts` |
| Encrypted client, and the proxy reads nothing (plain twin reads all) | `examples/encryption/08-jobs-live/connect.ts` |
| A plain client refused by an encrypted-only socket; let in with `allowPlain` | `08-jobs-live/refusals.ts` |
| Each refusal: another key, another audience, post-quantum required | `08-jobs-live/refusals.ts` |
| `4700` from a tampered frame, reconnect with new keys, resume, `gap` | `08-jobs-live/tampering.ts` (the proxy gains a `tamper` option) |
| `1011` from a key source that is down | `08-jobs-live/unavailable.ts` |
| `1001`, `4008`, `1008` rate limit, `1009`, `4401` | `examples/jobs/11-management-api/live-client-closes.ts` |
| `path` behind a rewriting proxy, no client option | `08-jobs-live/behind-a-proxy.ts` |
| `sealedPath` for a client past the proxy | `08-jobs-live/behind-a-proxy.ts` |
| `createSocket` with a bearer token for `authorize` | `08-jobs-live/cli-tail.ts` (an ops CLI tailing a queue) |
| `reconnect: false`, `maxRefusedRetries`, `messagesPerSecond` | `examples/jobs/10-options/live-client-options.ts` |
| `jobsLiveUrl` from `/meta`, `jobsLiveChannels` | `examples/jobs/11-management-api/live-client.ts` |
| Nest: an encrypted `BunJobsApiModule` and a service that reacts to failures | `examples/nest/16-encryption/jobs-live-client.ts` |
| The console on the public client (unchanged behaviour) | the existing `examples/ui/jobs` runs |

The playground gains `playground/live-tail.ts`, a CLI tail of its encrypted
jobs API.

## 15. Docs, site, skill

In the same PR as the client (L2), the four kept in step:

- **@bunnery/jobs README**: a section "Reading the live events from your own
  code" under "Live events", and "Encrypting the live events" gains the
  client, `sealedPath` versus the server's `path`, `createSocket`, the close
  codes by name, and the `allowPlain` caveat of §10.
- **@bunnery/encryption README**: the WebSocket section names the jobs
  client; "close frames are readable and can be forged" stated once.
- **@bunnery/ui README** (L3): the console's live feed runs on
  `connectJobsLive()` of `@bunnery/jobs/api/contract`.
- **Site**: a how-to, `site/content/jobs/how-to/read-live-events.mdx`, with
  its files in `examples/docs/jobs/read-live-events/` (snippets checked,
  `bun run pages` followed), in `src/sections.ts`;
  `encryption/how-to/encrypt-the-consoles.mdx` and `jobs/events.mdx` link it.
- **Skill**: `bun scripts/build-skill.ts`; the hand-written Pitfalls of
  `references/jobs.md` (never `allowPlain` beyond a migration; `onEvent`
  must be quick; refetch on `gap`) and `references/encryption.md` (close
  frames are not sealed).
- **Checks**: `cd site && bun run build`, `build-skill.ts --check`,
  `bun scripts/docsSync.ts` clean; `CHANGELOG.md` under 4.4.0.

## 16. JIT and AOT

The client runs on every message it receives, so it is held to the
fast-under-AOT patterns from its first commit: one fixed shape for each
frame and event object, options read once, no clone or merge per message,
one `JSON.parse` per frame, the bounded `seq` set reused, no regular
expression built per message. `@bunnery/jobs`'s `api/contract` goes in
`REQUEST_ENTRIES` beside `encryption/client` and `signatures/client` (if
the root does not reach it; otherwise the root's row covers it), with
a driver (`__tests__/api/live/aot-driver.ts`) that serves an encrypted
`createJobsApi` in process, connects, and receives one event at the top
level, checked with `bun check --aot --explain` (a bare entry of exported
functions reads "no slow code" without looking). No speed comparison is run
without the user's yes.

## 17. PRs in order

| PR | Package | What | Size |
|---|---|---|---|
| **L0** | docs | this plan updated with the user's decisions (§0) | small |
| **L1** | @bunnery/encryption | the opener's `address` and `socket`, its marker, tests | small: about 120 lines of code, 250 of tests |
| **L2** | @bunnery/jobs | in `./api/contract`: the client moved from @bunnery/ui (about 1,450 lines) and its 930-line test, `connectJobsLive` and the helpers (about 300 new), the two close keys, the tests of §13, packaging, consumer-check, treeShaking, the AOT driver, README, site page, skill | large: about 1,750 lines of code, 2,000 of tests |
| **L3** | @bunnery/ui | the console onto it, its copy deleted, tests and budget | medium: about −1,450 and +200 |
| **L4** | examples, playground | §14 | medium: about 900 lines |

| **L5–L7** | jobs, nest | the extras of §19, once their shapes are approved | medium each |

L1 is stacked on L0, L2 on L1, L3 on L2, L4 on L3, and the extras on L4.
All before 4.4.0, after batch 2 lands.

## 18. Risks

- **A moved client is a public contract now.** Defaults the console tuned
  privately (backoff, retries, the send budget) become behaviour an app
  relies on. The table of §4 freezes them deliberately.
- **Test seams on a public object.** `"~internals"` is reachable from apps;
  its JSDoc says it is not theirs, and nothing documents it.
- **The move touches the UI's most order-sensitive tests** (HandleLedger,
  fake timers, the `--randomize` seeds). Keeping `createSocket` and the
  timers as seams, and moving the unit test unchanged, keeps the risk small.
- **Version skew.** A new jobs client with an old encryptor works without
  the new options and refuses clearly with them (§6). The console and jobs
  publish in lockstep.
- **Node is unproven** for `createSocket` with headers; the README says so.
- **Forged close frames** can stop a client (§10); accepted and documented.
- **@bunnery/encryption is a preview**: the client inherits the label until
  the outside review, and the README says so.
- **Heavy runs**: L2 and L3 need the jobs and UI suites once, through the
  coordinator's combined gate.

## 19. The extras (D4)

In 4.4.0, but their names and shapes are proposals until the user approves
them; nothing here is built before that. Each is its own part after L4,
on top of the approved core, with no change to the wire.

- **An async iterator over the events** (L5).
- **A resume across a restart of the process** (L6): what is persisted,
  where, and its limits (the server's replay buffer is bounded and held in
  memory, so the resume covers a restart shorter than what it holds, and a
  `gap` covers the rest).
- **A Nest `BunJobsLiveModule`** (L7), in @bunnery/nest's `./jobs` entry,
  one role per file.

The proposed shapes are recorded here once sent, and the user's answer
beside them.
