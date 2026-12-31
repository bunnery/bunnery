# The @bunnery/jobs remote-worker protocol, version 1

This document specifies how a **worker** (a @bunnery/jobs `RemoteWorker` or
`RemoteRunner`, which holds the queue and the job's lock) hands an attempt
to a **remote executor** (a process that runs the job's code and answers
with its outcome), and how the two keep each other honest. It is written for
someone implementing an executor, or a worker, in another language, with no
access to the code: everything a peer must do is here, and the examples
below are real exchanges with the reference executor,
`createRemoteExecutor()` from `@bunnery/jobs/remote`.

- [`openapi.json`](openapi.json), beside this file, is the executor's HTTP
  surface as OpenAPI 3.1, with every message as a JSON Schema. It is
  generated from the same schemas the reference executor validates with.
- [`LIMITATIONS.md`](LIMITATIONS.md) says what the protocol and each
  binding do not do.
- [The reference executors](https://github.com/bunnery/bunnery/tree/develop/executors#readme) implement the `http`
  and `http-stream` bindings of this document in C#, C++, Go, Java, Kotlin, Node.js,
  PHP, Python, Ruby, Rust and Swift, on each language's standard library, and are held to the same
  conformance checks as `createRemoteExecutor()`. Start from one of them
  rather than from nothing.

The key words MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD
NOT, RECOMMENDED, MAY and OPTIONAL are to be read as described in RFC 2119
and RFC 8174 when, and only when, they appear in capitals. Text marked
*informative* states what the reference implementations do, and is not a
requirement.

## Contents

1. [The parties and the bindings](#1-the-parties-and-the-bindings)
2. [Messages](#2-messages)
3. [Signing](#3-signing)
4. [The handshake](#4-the-handshake)
5. [Invoking jobs](#5-invoking-jobs)
6. [Outcomes](#6-outcomes)
7. [Attempts: idempotency, fencing and redelivery](#7-attempts-idempotency-fencing-and-redelivery)
8. [Cancel, status, ping and health](#8-cancel-status-ping-and-health)
9. [Problems](#9-problems)
10. [Sessions and text frames](#10-sessions-and-text-frames)
11. [Runs](#11-runs)
12. [Versions and extensions](#12-versions-and-extensions)
13. [Transcripts](#13-transcripts)
- [Appendix A: the `http` binding](#appendix-a-the-http-binding)
- [Appendix B: the `http-stream` binding](#appendix-b-the-http-stream-binding)
- [Appendix C: the `ws` binding](#appendix-c-the-ws-binding)
- [Appendix D: the `tcp` binding](#appendix-d-the-tcp-binding)
- [Appendix E: the `udp` binding (experimental)](#appendix-e-the-udp-binding-experimental)
- [Appendix H: not yet specified](#appendix-h-not-yet-specified)
- [Appendix F: HTTP/2 and HTTP/3](#appendix-f-http2-and-http3)
- [Appendix G: an informative `.proto` of the messages](#appendix-g-an-informative-proto-of-the-messages)
- [Appendix I: the `sse` binding](#appendix-i-the-sse-binding)
- [Appendix V: test vectors](#appendix-v-test-vectors)

## 1. The parties and the bindings

The **worker** claims a job from its queue, holds the job's lock while the
attempt runs, and settles the job from the executor's answer. The
**executor** runs the job and answers. The executor never touches the queue:
the worker is the only one that writes the job's state, so an executor
cannot complete, fail or retry a job except by answering.

Everything is **push**: the worker sends, the executor answers. A
**binding** is how the messages travel:

| Binding | Shape | Specified in |
|---|---|---|
| `http` | one signed `POST` per operation, one signed answer at its end | [Appendix A](#appendix-a-the-http-binding) |
| `http-stream` | the same `POST` for an invoke, answered with a stream of signed text frames | [Appendix B](#appendix-b-the-http-stream-binding) |
| session | a long-lived two-way channel (a WebSocket, a platform's duplex stream) carrying signed, numbered text frames | [§10](#10-sessions-and-text-frames) |
| `ws` | a session over one WebSocket the worker dials | [§10](#10-sessions-and-text-frames), [Appendix C](#appendix-c-the-ws-binding) |
| `tcp` | a session over TCP, TLS or a Unix socket, carrying signed, numbered binary frames, sealed where the channel is not confidential | [Appendix D](#appendix-d-the-tcp-binding) |
| `tcp-reverse` | the same, over a connection the executor dials to a listening worker | [§10.8](#108-executors-that-dial-in), [D.5](#d5-executors-that-dial-in-tcp-reverse) |
| `sse` | a session over plain HTTP/1.1: the executor's frames on one event stream, the worker's in signed `POST`s | [Appendix I](#appendix-i-the-sse-binding) |
| `udp` (experimental) | a session over UDP datagrams, one sealed binary frame each, made reliable and ordered by acknowledgements, retransmission and a window | [Appendix E](#appendix-e-the-udp-binding-experimental) |
| `udp-reverse` (experimental) | the same, on connection ids the executor opens at a listening worker | [§10.8](#108-executors-that-dial-in), [E.7](#e7-executors-that-dial-in-udp-reverse) |

`http` and `http-stream` MAY also run over HTTP/2 or HTTP/3, with nothing on
the wire changed ([Appendix F](#appendix-f-http2-and-http3)).

Every binding carries the same messages ([§2](#2-messages)). What differs is
how they are framed and authenticated: an HTTP message is signed as a
whole ([§3](#3-signing)), a text frame carries its own MAC and sequence
number ([§10.2](#102-the-text-frame)), and a binary frame its own MAC or
seal, sequence number and packet number ([§10.6](#106-the-binary-frame)).

## 2. Messages

A message is a JSON object (RFC 8259) encoded as UTF-8, with an `op` member
naming what it is. The ops are:

| `op` | From | Carried on | Meaning |
|---|---|---|---|
| `handshake` | executor | HTTP | The answer to a `GET`: what the executor is and does ([§4](#4-the-handshake)) |
| `invoke` | worker | all | Run these jobs ([§5](#5-invoking-jobs)) |
| `invoke-result` | executor | HTTP | Every outcome of an invoke, at its end ([§6](#6-outcomes)) |
| `accepted` | executor | stream, session | This attempt has started |
| `rejected` | executor | all | This attempt was not started, and why |
| `progress` | executor | stream, session | The job's progress, as it changes |
| `log` | executor | stream, session | A line the job logged |
| `heartbeat` | executor | stream, session | What runs here now, and the executor's capacity |
| `result` | executor | all | The attempt completed |
| `fail` | executor | all | The attempt failed |
| `cancel` | worker | all | Stop these attempts ([§8](#8-cancel-status-ping-and-health)) |
| `cancel-result` | executor | HTTP | Which of them it stopped |
| `status` | worker | all | What became of these attempts |
| `status-result` | executor | all | Their states, with retained outcomes |
| `ping` | worker | all | Are you there |
| `pong` | executor | all | Here, with capacity |
| `health` | worker | all | Run your checks |
| `health-result` | executor | all | Their results |
| `hello` | either | session | The session's first frame ([§10](#10-sessions-and-text-frames)) |
| `welcome` | either | session | The answer to `hello` |
| `ack` | either | session | A bare acknowledgement |
| `close` | either | stream, session | The channel ends, with a code |
| `problem` | either | session | A problem, fatal or not ([§9](#9-problems)) |
| `message` | either | session | A run's own message ([§11](#11-runs)) |

On HTTP, every message is an **envelope**: it carries `v`, the protocol
version (the number `1`), and, all but the handshake, the request's own
`id`, which its answer repeats. Messages inside a stream or a session carry neither, since the
frame around them authenticates them.

Every message MAY carry `at`, the sender's clock in epoch milliseconds. It
is informative: a receiver MUST NOT make a decision on it.

**Unknown members are ignored.** A receiver MUST accept, and SHOULD pass on
unchanged, members of a message it does not know. A sender MUST NOT rely on
a receiver understanding a member that a feature ([§4.2](#42-features))
does not promise. This is what lets an executor lag a version behind, one
feature at a time.

The members of each message, their types and bounds, are the schemas in
[`openapi.json`](openapi.json) (`components.schemas`). A message that is not
valid JSON, or does not match its op's schema, is refused with `VALIDATION`
([§9](#9-problems)).

Common shapes:

- **An instant** is a non-negative integer of epoch milliseconds.
- **A job id** is a string of 1 to the queue's maximum id length.
- **A fence** is `<lock token>:<claimed at>`: a token with no whitespace,
  a colon, and the claim's epoch milliseconds (1 to 16 digits), at most 256
  characters ([§7.2](#72-fencing)).
- **A problem code** matches `^[A-Z][A-Z0-9_]*$`, so a code from a newer
  peer still parses.
- **A nonce** is 128 random bits as unpadded base64url (22 characters).
- **A job reference** is `{ queue: { ns, queue }, job, attempt }`.

## 3. Signing

Every HTTP message is signed with a secret the worker and the executor
share. The secret MUST be at least 32 bytes. Either side MAY hold a
**rotation list** of secrets: the first signs, any verifies. To rotate, put
the new secret first everywhere, deploy, then remove the old one.

### 3.1 The signature header

```text
bun-jobs-signature: t=<unix seconds>,v1=<lower-case hex HMAC-SHA256>
```

The MAC is HMAC-SHA256 keyed with the UTF-8 bytes of the secret, over the
**payload**:

| Message | Payload |
|---|---|
| a request with a body | `t "." "q" "." body` |
| a response with a body | `t "." "r" "." body` |
| a request without a body (`GET`) | `t "." "q" "." id`, where `id` is the request's `bun-jobs-id` |

`t` is the signing time in decimal Unix seconds; `body` is the **exact
bytes** sent. The direction letter means a captured request can never be
replayed as a response, nor the reverse. A bodyless request's `bun-jobs-id`
MUST match `^[\w.:~-]{1,200}$`, which no JSON body can.

### 3.2 Verifying

A receiver MUST verify a message **before parsing its body**, against the
raw bytes received, never against a re-serialised object. It MUST refuse:

- with `SIGNATURE_MISSING`, a message with no signature or one that does
  not parse;
- with `SIGNATURE_INVALID`, one whose MAC matches none of its secrets, or
  was made for the other direction;
- with `SIGNATURE_TIMESTAMP`, an authentic one whose `t` is more than 300
  seconds from its own clock **in either direction**. A receiver MAY narrow
  this window, and MUST NOT widen it;
- with `REPLAYED`, an authentic, fresh one it has already accepted within
  the window. The executor keys this on the signed payload.

All four are answered `401` with a problem ([§9](#9-problems)) and **no
signature**, so a caller without the secret never obtains a signature over
bytes it chose. Every answer to an authenticated request MUST be signed as
a response, with `bun-jobs-id` set to the request's.

A worker MUST verify every answer it acts on as a response, and MUST NOT
settle a job from an answer that does not verify. *Informative:* the
reference worker counts such an answer against the executor's circuit
breaker and leaves the attempt to be asked about later; it fails no job for
it.

## 4. The handshake

A `GET` on the executor's URL answers with the `handshake` document. Sent
without a signature it is the **public** document; sent signed as a
bodyless request ([§3.1](#31-the-signature-header)), it is the **full**
document, signed as a response.

| Member | In | Meaning |
|---|---|---|
| `protocols` | both | Every protocol version it speaks, at least one |
| `authenticated` | both | `null` unsigned, `false` when the signature did not verify, `true` when it did |
| `maxBatch` | both | The most jobs one invoke may carry |
| `maxDurationMs` | both | The longest one attempt may run here |
| `now` | both | Its clock, epoch ms |
| `name`, `runtime`, `sdk` | full | What it calls itself, what it runs on, and its implementation |
| `names` | full | The job names it runs; `"*"` means any |
| `runners` | full | The runner ids whose runs it takes ([§11](#11-runs)); `"*"` means any |
| `maxBodyBytes` | full | The largest request body it reads |
| `features` | full | What it supports, each with a version string ([§4.2](#42-features)) |
| `secretHash` | full | The lower-case hex SHA-256 of the UTF-8 bytes of its first secret |

The public document says only what a load balancer's probe needs. A worker
MUST read the full one before invoking, and SHOULD read it again after a
failure that suggests the executor changed (a deploy, a rotated secret).

`secretHash` lets an operator tell two executors' secrets apart without
seeing either. *Informative:* the reference worker does not act on it.

### 4.1 Choosing a version

The worker chooses the highest version in both its own list and
`protocols`, and sends it as `bun-jobs-protocol` on every request. With
none in common it MUST NOT invoke. An executor that receives a version it
does not speak MUST answer `400` `UNSUPPORTED_PROTOCOL`, listing the
versions it does speak in `supported`. This document is version `1`.

### 4.2 Features

`features` maps a feature's name to its version string (`"v1"`). A worker
MUST NOT use a feature an executor does not list, and MUST ignore names it
does not know.

| Feature | Promises |
|---|---|
| `cancel` | it answers `cancel` and stops the attempts named ([§8](#8-cancel-status-ping-and-health)) |
| `idempotency` | it answers a redelivered attempt from its record instead of running it again ([§7](#7-attempts-idempotency-fencing-and-redelivery)) |
| `fencing` | it refuses an attempt older than one it has seen for the same job (`STALE_FENCE`) |
| `progress-stream` | it answers an invoke as a stream when asked ([Appendix B](#appendix-b-the-http-stream-binding)) |
| `stream-resume` | it holds a stream's frames for a while after a cut, for the worker to ask for again |
| `replay-protection` | it refuses a replayed signature (`REPLAYED`) |
| `health` | it answers `health` with its checks |
| `canary` | it runs the built-in canary job ([§8.4](#84-health-and-the-canary)) |
| `attempt-status` | it answers `status` with what became of an attempt |
| `session` | it serves sessions ([§10](#10-sessions-and-text-frames)) |
| `resume` | it resumes a dropped session ([§10.5](#105-resumption)), on a session's `welcome` only |
| `run` | it runs runners' runs ([§11](#11-runs)) |
| `sse-session` | it serves sessions over the `sse` binding ([Appendix I](#appendix-i-the-sse-binding)) |

## 5. Invoking jobs

An `invoke` carries one or more jobs of one queue:

| Member | Meaning |
|---|---|
| `id` | The request's id, unique per request, retries included |
| `kind` | `"job"` (the default) or `"run"` ([§11](#11-runs)) |
| `now` | The worker's clock when it sent this, epoch ms |
| `deadlineAt` | When the worker stops waiting for the answer, on its clock |
| `namespace`, `queue` | Where the jobs come from |
| `worker` | `{ id, key }`: the worker sending it. Required on HTTP |
| `jobs` | The jobs, at least one |
| `run` | With `kind: "run"`: the run ([§11](#11-runs)) |

Each job:

| Member | Meaning |
|---|---|
| `id`, `name`, `data` | The job, and the handler its name selects |
| `attempt` | Which attempt this is, from 1 |
| `maxAttempts`, `createdAt`, `priority`, `repeatKey`, `parent` | Informative copies of the job's own fields |
| `timeoutMs` | The job's own time limit, when it has one |
| `idempotencyKey` | The attempt's key ([§7.1](#71-idempotency)) |
| `fence` | The claim this attempt holds ([§7.2](#72-fencing)) |
| `delivery` | Which delivery of this attempt this is, from 1 ([§7.3](#73-redelivery)) |

**Time.** The executor MUST abort an attempt, and answer it as a timeout
failure, once the smallest of these has passed since it started:

- its own `maxDurationMs`;
- the job's `timeoutMs`, when it is positive;
- `deadlineAt - now`, both read from the **worker's** clock. An executor
  MUST NOT compare `deadlineAt` with its own clock: the two may differ.

**Batches.** An invoke carries at most `maxBatch` jobs. A job past it, a
name the executor does not run, or a job for which it has no free slot is
answered without being run: past the batch or with no slot, `rejected`
`BUSY`; an unknown name, a `fail` outcome with `status`
`handler-not-found`.

## 6. Outcomes

Every job of an invoke gets exactly one outcome, keyed by `job` and
`attempt`:

- **`result`**: `status: "completed"`, the handler's `result`, and the
  attempt's `fence`.
- **`fail`**: `status` is `failed` (retryable), `failed-fatal` (never
  retried) or `handler-not-found`; `error` is the error, as
  `{ name, message, code?, stack?, cause?, data? }`; `retryAfterMs` MAY ask
  the worker to wait before the next attempt. The `status` alone decides
  whether the job is retried: a worker MUST retry a `failed` attempt as the
  job's attempts allow and MUST NOT retry a `failed-fatal` one, whatever
  the error's `name` or `code` says. An executor that means "never retry"
  sends `failed-fatal`; naming the error `UnrecoverableJobError` under
  `failed` does not.
- **`rejected`**: the attempt was not started. `code` says why:

  | `code` | Meaning | Burns the attempt? |
  |---|---|---|
  | `BUSY` | no free slot, or past `maxBatch` | no: the worker tries again, after `retryAfterMs` when given |
  | `DRAINING` | the executor is shutting down | no |
  | `DUPLICATE_RUNNING` | this attempt runs on another instance now | no: the worker asks again later |
  | `STALE_FENCE` | a newer claim of this job has been seen | the worker's claim is gone; it settles nothing |

A `result` or `fail` MAY carry the attempt's last `progress`, its
`durationMs`, and `logs`, each `{ at, line }`. On the `http` binding that is
the only way progress and logs arrive.

**A job's failure is never a transport failure.** An executor MUST answer a
job that threw with a `fail` outcome inside a successful answer, never with
an HTTP error, a `problem` or a `close`.

## 7. Attempts: idempotency, fencing and redelivery

The worker may not know whether an answer it never received was ever sent.
These rules make sending again safe.

### 7.1 Idempotency

Each attempt has an `idempotencyKey`, the same on every delivery of that
attempt and different for every other attempt (*informative:* the reference
worker uses `<namespace>:<queue>:<job id>:<created at>:<resets>:<attempt>`,
where `<created at>` is the job's `createdAt` in epoch milliseconds and
`<resets>` how many times a retry numbered its attempts from 0 again, so a job
added again under the id of an earlier one, and a retried job, get keys of
their own). An executor that
advertises `idempotency`:

- MUST record an attempt's outcome under its key once it finishes, and keep
  it for a period of its choosing (*informative:* 10 minutes by default);
- MUST answer a later delivery of a finished attempt with the recorded
  outcome, **without running the job again**;
- MUST answer `rejected` `DUPLICATE_RUNNING` to a delivery of an attempt
  still running on **another** instance, and MAY answer one still running
  on itself by waiting for that run's outcome.

A handler's side effects outside the executor are not covered: an executor
that loses its record (a restart, an in-memory store) runs the attempt
again. Handlers SHOULD key their durable writes by `idempotencyKey`.

### 7.2 Fencing

A fence names a claim: when a job's lock is lost and the job claimed again,
the new claim has a later `claimedAt`. An executor that advertises
`fencing` MUST order two fences of one job by their `claimedAt` and refuse
the older with `rejected` `STALE_FENCE`. Two fences it cannot order (equal
instants, different tokens) MUST be let through. Every outcome carries the
fence of the attempt it answers, and a worker MUST NOT settle a job from an
outcome whose fence is not its current claim's.

### 7.3 Redelivery

`delivery` counts how many times this attempt has been sent, from 1. A
worker that did not get an answer MAY send the attempt again with the same
`idempotencyKey` and `fence`, `delivery` one higher, and a **new request
`id`** (and so a new signature: a copy of the old request is a replay, and
is refused). This does not start a new attempt.

What a worker does with an attempt whose answer it lost depends on what it
knows (*informative:* what the reference worker does):

| What it knows | What it does |
|---|---|
| The executor never confirmed the attempt (no `accepted`, no outcome) | sends it again, as above, within the same attempt |
| The executor confirmed it, and answers `status` | settles from the retained outcome, or keeps waiting while it is `running` |
| The executor confirmed it, then answers nothing | ends the attempt as lost; it is retried as the job's retry policy says |

## 8. Cancel, status, ping and health

### 8.1 Cancel

`cancel` names attempts (job references) and an optional `reason`:
`timeout`, `lock-lost`, `closing` or `cancelled`. An executor MUST abort
each attempt it runs, and answer which it did in `cancel-result`
(`cancelled: true` or `false` per reference). A cancelled attempt still
gets its outcome, normally a `fail`.

### 8.2 Status

`status` names attempts; `status-result` answers each with `state`:

- `running`: it runs here now;
- `done`: it finished, and `outcome` is its retained `result` or `fail`
  (without `job` and `attempt`, which the reference already carries);
- `unknown`: this executor never had it, or no longer remembers it.

A worker MUST treat `unknown` as "not run here", never as a failure of the
job: the attempt is sent again, or ended as lost, by
[§7.3](#73-redelivery).

### 8.3 Ping

`ping` is answered by `pong`, with the executor's `capacity`
(`{ inFlight, max, accepting? }`). It runs no job and no check.

### 8.4 Health and the canary

`health` is answered by `health-result`: `ok`, the `capacity`, and the
author's `checks`, each `{ id, status: "pass" | "fail", detail? }`. `ok`
is false while any check fails.

An executor that advertises `canary` runs a built-in job named
`bun-jobs:canary` as it runs any other: it reports progress at fixed
intervals and completes. A worker uses it to prove that a job really runs,
and, over a stream, whether the path between them delivers frames as they
are sent ([Appendix B.5](#b5-buffering-on-the-way)). The canary's name MUST
NOT be used for anything else.

## 9. Problems

A transport-level refusal is an RFC 9457 problem:

```json
{ "type": "urn:bun-jobs:error:SIGNATURE_INVALID", "title": "Signature invalid", "status": 401, "code": "SIGNATURE_INVALID", "detail": "…" }
```

On HTTP it is the body of the error status, `application/problem+json`. On
a session it is a `problem` message (`fatal: true` ends the session) or a
`close` carrying the code. In a stream it is a `close` frame.

| Code | HTTP | Meaning |
|---|---|---|
| `UNSUPPORTED_OP` | 400 | The receiver does not implement this `op`. The sender records the capability absent |
| `UNSUPPORTED_PROTOCOL` | 400 | No version in common; `supported` lists the receiver's |
| `VALIDATION` | 400 | Authentic, but not JSON or not its op's schema; `issues` says where |
| `SIGNATURE_MISSING` | 401 | No signature, or one that does not parse |
| `SIGNATURE_INVALID` | 401 | The MAC matches no secret, or was made for the other direction |
| `SIGNATURE_TIMESTAMP` | 401 | Authentic, but outside the replay window |
| `REPLAYED` | 401 | Authentic and fresh, but already accepted |
| `EXECUTOR_UNKNOWN` | 403 | An authentic `hello` from an executor whose name the listening worker does not accept ([§10.8](#108-executors-that-dial-in)) |
| `ISOLATION_REQUIRED` | 403 | An authentic `hello` from an executor whose declared `isolation` falls short of what the listening worker requires ([§10.8](#108-executors-that-dial-in)) |
| `ATTEMPT_UNKNOWN` | 404 | A stream or attempt this instance does not hold |
| `SESSION_ELSEWHERE` | 409 | An `sse` session's request reached an instance that does not hold the session ([Appendix I](#appendix-i-the-sse-binding)) |
| `TOO_LARGE` | 413 | A body above `maxBodyBytes` |
| `INTERNAL` | 500 | The receiver itself failed to answer, never a job's failure. A worker treats it as a transport error |
| `BUSY`, `DRAINING`, `DUPLICATE_RUNNING`, `STALE_FENCE` | (outcome) | Per attempt, in a `rejected` outcome ([§6](#6-outcomes)) |
| `SEQUENCE_GAP` | (close) | A session frame out of sequence ([§10.3](#103-sequence-and-acknowledgement)) |
| `FRAME_TOO_LARGE` | (close) | A session frame above `maxMessageBytes` |
| `COMPLETE` | (close) | The `close` that ends a streamed invoke normally |

A receiver MUST NOT answer a code from this table for a case it does not
describe, and MUST treat a code it does not know as a transport error.

## 10. Sessions and text frames

A session is a two-way channel that carries many attempts, opened by
either side (the **dialler**) to the other (the **dialled**). The channel
itself need not be trusted: every frame on it is MAC'd and numbered.

### 10.1 Opening

The dialler's first frame is `hello`: `v`, its `protocols`, its `role`
(`gateway` for the worker's side, `executor`), a fresh `nonce`, and `t`,
its clock in Unix seconds. The worker's `hello` also carries `worker` and
MAY carry `want` (`keepaliveMs`, `heartbeatMs`, `ackDelayMs`) and
`features`.

The dialled side MUST refuse a `hello` whose MAC does not verify
(`SIGNATURE_INVALID`), whose `t` is more than 300 seconds from its clock
(`SIGNATURE_TIMESTAMP`), whose nonce it has seen in the window (`REPLAYED`)
or with no version in common (`UNSUPPORTED_PROTOCOL`), by closing the
channel with the code as the reason. On binary frames
([§10.6](#106-the-binary-frame)), where a stream binding carries no close
reason, it SHOULD first send a **refusal** in the `welcome`'s place when
the `hello`'s MAC verified: a `close` with the code (and, for
`UNSUPPORTED_PROTOCOL`, `supported`), at `seq` 0 with the `HANDSHAKE`
flag, MAC'd like a `welcome` with the `hello`'s nonce and under the key
that verified the `hello`. It MUST NOT send one for a `hello` whose MAC
did not verify. A dialler that verifies a refusal treats it as the
refusal it names; one that does not verify is the dialled side refusing
the key (`SIGNATURE_INVALID`), whatever code it claims. Otherwise it answers `welcome`: the
chosen `protocol`, its `role`, its own fresh `nonce`, what the handshake
would say (`name`, `runtime`, `sdk`, `names`, `runners`, `maxBatch`,
`maxDurationMs`, `features`), `maxMessageBytes` (the largest frame this
channel carries to it, which a worker MUST NOT exceed), the `timing` it will keep
(`keepaliveMs`, `heartbeatMs`), its `capacity` and its `now`. A `hello`
MAY carry `resume` to resume a dropped session, and `welcome` says in
`resumed` whether it did ([§10.5](#105-resumption)); `resumed: null` is a
new session.

With a rotation list, the dialled side MACs `welcome`, and every frame
after it, with **the key that verified the `hello`**, not its first key:
a dialler still on the old key can then read the answer. The dialler MACs
with its first key, as everywhere.

On binary frames, `hello` and `welcome` also agree whether the session is
**sealed** ([§10.7](#107-sealing)): the dialler sets `seal: true` in
`hello` when its own path is not confidential, and the dialled side
answers `seal: true` in `welcome` when the `hello` asked or its own view
of the channel is not confidential. The session is sealed, both ways, when
and only when `welcome` says `seal: true`. A dialler that asked and is
answered without it MUST end the session (`VALIDATION`): both messages are
MAC'd, so nothing on the way can have removed the flag. Text frames have
no sealed form: a `hello` asking for it on text frames is refused with
`VALIDATION`.

A dialled side MAY refuse a `hello` for its own reasons with a code of
[§9](#9-problems), the same way: a listening worker refuses an executor it
does not accept with `EXECUTOR_UNKNOWN` ([§10.8](#108-executors-that-dial-in)).
On a stream binding with no close reason, the refusal of a `hello` that
verified travels as a refusal frame ([D.3](#d3-opening-refusing-and-closing)).

### 10.2 The text frame

Every message on a session, and every frame of a streamed answer
([Appendix B](#appendix-b-the-http-stream-binding)), is one line of UTF-8:

```text
frame = "BJ1" SP seq SP ack SP mac SP json
mac   = base64url-unpadded( HMAC-SHA256( key, "BJ1" LF sid LF dir LF seq LF ack LF json ) )
```

- `seq` and `ack` are canonical decimal: no sign, no leading zero, at most
  2^53 − 1. `mac` is 43 characters. `json` is the rest of the line, kept
  byte for byte. No raw CR or LF may appear anywhere in a frame.
- `key` is the UTF-8 bytes of the secret, as for HTTP. With a rotation
  list the first key MACs and any verifies.
- `sid` is the session: the dialler's nonce, `"."`, the dialled side's
  nonce. `hello` is MAC'd with `sid` `-`, and `welcome` with the `hello`'s
  nonce; a streamed answer's frames use the invoke's `id`.
- `dir` is the **sender's** role: `g` for the worker's side, `e` for the
  executor's. A frame never verifies as the other side's, so it cannot be
  reflected back at its sender.

A receiver MUST check the line's length, then the MAC, before parsing the
JSON, and MUST find the four spaces itself: splitting the line on spaces
with a limit drops the JSON in several languages.

### 10.3 Sequence and acknowledgement

Frames other than `hello`, `welcome` and a bare `ack` are **sequenced**:
each side numbers its frames from 1, and `ack` carries the last `seq` it
has received from the peer. Checked only **after** the MAC, a frame whose
`seq` is:

- one more than the last delivered: delivered;
- lower or equal: a duplicate, dropped without error;
- higher: a gap. The receiver MUST close the session with `SEQUENCE_GAP`.

`seq` 0 marks the unsequenced frames, always passed on. The peer's `ack`
only moves forward; one higher than anything this side has sent is a
protocol error, and ends the session.

A sender keeps every sequenced frame, as the exact line sent (a binary
frame: its payload, [§10.6](#106-the-binary-frame)), until the
peer's `ack` covers it: its **outbox**, which a resume sends again
([§10.5](#105-resumption)). A side that has delivered a frame and sends
nothing within `ackDelayMs` (asked in `hello`'s `want`, from 0 to 1000;
default 50) sends a bare `ack` (`{"op":"ack"}`, `seq` 0) carrying it, so the
peer can let its outbox go. *Informative:* the reference executor bounds
each session's outbox by `resumeBufferBytes` (default 4 MiB) and the
reference worker by 4 MiB; when it is full, new frames wait for the peer's
acknowledgement, and are never dropped.

A binary frame also carries a **packet number**, `pn`: each side numbers
every frame it sends from 0, up by one each time, whether sequenced or not,
for the whole session and in the order the frames reach the channel. A
frame sent again ([§10.5](#105-resumption)) takes a new `pn`. On the `tcp`
binding a receiver MUST refuse a frame whose `pn` is not higher than the
last one it accepted from that peer in the session, and end the session
(`VALIDATION`): a stream never reorders, so such a frame was sent again by
someone else. The `hello` and `welcome` of a channel are checked against
nothing before them.

### 10.4 Keeping a session alive

The executor MUST send a `heartbeat` at least every `keepaliveMs` (listing
what runs, `{ job, attempt, since }`, and its `capacity`), and the worker
SHOULD `ping` a quiet session. *Informative:* the reference worker drops a
session that has said nothing for 2.5 keepalive intervals, and asks about
an attempt left out of the heartbeats for 3; it then asks `status` for the
session's attempts.

A draining executor tells each session with `close` `DRAINING` and
`drain: true`; the worker then sends that session's next attempts
elsewhere.

### 10.5 Resumption

A session outlives its channel. When the channel drops (it ends, a send
fails, or nothing arrives within the liveness timeout), a dialler whose
peer advertises `resume` MAY open a new channel and send a `hello` with

```json
"resume": { "sid": "<the session id>", "received": <the last seq it delivered> }
```

The `hello` is new in every other way: a fresh `nonce`, a fresh `t`, MAC'd
with `-`, refused as in [§10.1](#101-opening). The dialled side resumes the
session when it still holds it, the same `worker` opened it, and
`received` is neither more than it sent nor less than the dialler already
acknowledged. It then answers a `welcome` (MAC'd with the new `hello`'s
nonce) with

```json
"resumed": { "sid": "<the session id>", "received": <the last seq it delivered> }
```

and both sides go on under the old `sid` and sequence: each drops from its
outbox what the other's `received` covers and sends the rest again, the
same lines byte for byte and in order, before anything new; a binary frame
is the same payload, built again under the sender's next `pn` and its
latest `ack`, and sealed again with the session's keys
([§10.7](#107-sealing)). What arrives
twice is a duplicate ([§10.3](#103-sequence-and-acknowledgement)). A
channel the dialled side still holds for the session is closed with
`SUPERSEDED`. A run's `message`s keep their order across a resume.

Otherwise the `welcome` says `resumed: null` and opens a new session under
a new `sid`. The worker then asks `status` about the old session's
attempts on it: `done` settles from the outcome the executor kept,
`running` sends the attempt again under the same idempotency key, which
joins it, and `unknown` is lost.

On a binary session, a resuming `hello` MUST ask the `seal` the session
began with ([§10.7](#107-sealing)), and the dialled side MUST NOT resume a
session into a channel it would seal otherwise: it answers
`resumed: null`. A dialler MUST end a channel whose `welcome` resumes the
session sealed otherwise (`VALIDATION`).

*Informative:* the reference executor keeps a dropped session for
`resultRetentionMs` (default 10 minutes), its attempts running on and
their frames waiting in the outbox; it gives the session up early when
the outbox fills while no channel carries it. It keeps every outcome it
sent until the gateway acknowledges it, and for `resultRetentionMs` after
the session is given up, and answers `status` from those, with or without
an idempotency store. The reference worker tries for `resumeWindowMs`
(default 30 s), with a backoff from 250 ms to 5 s and jitter, and only
over a channel its provider declares resumable. A channel that drops again
before any frame crosses it continues the same window, so a frame that kills
every channel it is sent on ends the session within one window.

A dialler SHOULD bound its resumes the same way: a frame that kills the
channel it is sent on is replayed on every resumed channel.

### 10.6 The binary frame

A transport that carries bytes rather than text lines (the `tcp` binding)
carries each message as one binary frame. Integers are big-endian:

| Offset | Size | Field | Meaning |
|--:|--:|---|---|
| 0 | 2 | `magic` | `0x42 0x4A` (`"BJ"`) |
| 2 | 1 | `version` | `0x01` |
| 3 | 1 | `flags` | bit 0 `SEQUENCED` (`seq` is not 0), bit 1 `SEALED`, bit 2 `HANDSHAKE` (`hello`, `welcome` and a refusal's `close` at `seq` 0), bit 3 `RESET`; the other bits MUST be 0 |
| 4 | 8 | `connId` | 0 on the `tcp` binding |
| 12 | 8 | `pn` | The packet number ([§10.3](#103-sequence-and-acknowledgement)) |
| 20 | 8 | `seq` | As in a text frame; 0 for an unsequenced frame |
| 28 | 8 | `ack` | As in a text frame |
| 36 | 8 | `sack` | 0 on the `tcp` binding |
| 44 | 2 | `fragIndex` | 0 on the `tcp` binding |
| 46 | 2 | `fragCount` | 1 on the `tcp` binding |
| 48 | N | `payload` | The message's JSON, as UTF-8; ciphertext when `SEALED` |
| 48 + N | 32 or 16 | `tag` | The HMAC-SHA256 tag (32 bytes), or the AES-GCM tag when `SEALED` (16) |

`pn`, `seq` and `ack` are at most 2^53 − 1. A frame that is not sealed is
MAC'd over a prefix, the header and the payload:

```text
tag = HMAC-SHA256( key, "BJ1b" LF sid LF dir LF header[0..48] payload )
```

with `key`, `sid` and `dir` as for a text frame
([§10.2](#102-the-text-frame)). A receiver MUST verify the tag before
reading the payload, and MUST refuse:

- a frame shorter than its header and tag, a `magic` or `version` it does
  not know, or a flag bit it does not know;
- a frame whose `SEQUENCED` flag does not match its `seq`, or whose
  `HANDSHAKE` flag does not match its op (a `close` at `seq` 0 is a
  refusal, [§10.1](#101-opening), and carries it);
- a refusal MAC'd with anything but a `hello`'s nonce as its `sid`;
- a frame whose `SEALED` flag does not match the session ([§10.7](#107-sealing));
- a `RESET`, or a frame with `fragCount` other than 1, on the `tcp` binding;
- a payload that is not UTF-8, or not a JSON object with an `op`.

### 10.7 Sealing

A binary session whose channel is not confidential by itself (plain TCP
to anything but a loopback address) is **sealed**: every frame after
`hello` and `welcome`, both ways, is encrypted with AES-256-GCM, and the
tag is the cipher's. `hello` and `welcome` are never sealed: they are
MAC'd, and they carry the nonces the keys come from.

```text
k_g, k_e = HKDF-SHA256( ikm  = key,
                        salt = nonceDialler || nonceDialled,   (the decoded 16 bytes of each)
                        info = "bun-jobs/1 aead g" | "bun-jobs/1 aead e",
                        L    = 32 )
nonce    = 0x00000067 ("g") | 0x00000065 ("e"), 4 bytes,  then pn, 8 bytes
aad      = "BJ1b" LF sid LF dir LF header[0..48]
payload  = AES-256-GCM-Encrypt( k_dir, nonce, json, aad )       (the 16-byte tag follows it)
```

`key` is the key that verified the `hello` ([§10.1](#101-opening)); each
side seals with its own direction's key (`k_g` for the worker's side) and
opens the peer's with the other. A frame that does not open is refused
like a MAC that does not verify (`SIGNATURE_INVALID`).

*Informative:* sealing gives the frames confidentiality and integrity on
the way. It does not authenticate the executor's address, and it is no
substitute for TLS where the network itself is hostile to the connection.

### 10.8 Executors that dial in

A worker MAY listen for executors instead of dialling one: an executor
with no inbound path (behind NAT, ingress off) dials out to it. The
executor is then the dialler, and everything after the handshake is as
above.

The executor's `hello` has `role: "executor"` and carries the handshake
document a `welcome` would: `names`, `maxBatch`, `maxDurationMs` and
`capacity` (all four required, else `VALIDATION`), and MAY carry `name`,
`runtime`, `sdk`, `runners`, `maxMessageBytes`, `timing` and `features`.
It SHOULD carry `executor`, an id of its own, random per process: a worker
counts the capacity of several sessions from one executor once, and
resumes a session only for the executor that opened it.

It MAY carry `isolation`, the isolation the executor declares it runs its
jobs in: `{ boundary, perJob, egress }`, with `boundary` one of `none`,
`container`, `gvisor`, `microvm` or `vm` (in that order, weakest first),
`perJob` whether each job gets a fresh boundary, and `egress` one of
`none`, `restricted` or `open` (strictest first). A `hello` without it
declares `{ "boundary": "none", "perJob": false, "egress": "open" }`. A
worker can compare the declaration with what it requires, and nothing
more: it is the executor's own claim, made by one that holds a valid
secret, and a worker cannot verify it.

The worker refuses the `hello` as in [§10.1](#101-opening), and also one
whose `role` is not `executor` (`VALIDATION`), and one whose `name` it
does not accept when it lists the executors it accepts
(`EXECUTOR_UNKNOWN`), and one whose declared `isolation` falls short of
what it requires (`ISOLATION_REQUIRED`: a weaker `boundary`, no `perJob`
when it is required, or a more open `egress`; its `detail` names what is
missing). Otherwise it answers `welcome` with `role:
"gateway"`, its fresh `nonce`, `protocol`, `features`, the `timing` it
keeps (`keepaliveMs`: the executor MUST send a `heartbeat` within it),
`maxMessageBytes` (the largest frame it takes), `resumed`, and MAY carry
`resumeAt`. A gateway runs no job: it fills the document's required
members with `names: []`, `maxBatch: 1`, `maxDurationMs: 1` and `capacity:
{ "inFlight": 0, "max": 0 }`, which an executor MUST ignore. The `sid` is
the executor's nonce, `"."`, the worker's ([§10.2](#102-the-text-frame)).

`resumeAt` is the worker's own direct address. Several workers of one
queue MAY listen behind one shared address, and a resume needs the worker
that holds the session, so an executor that lost its channel SHOULD redial
`resumeAt` first and the shared address second. The worker holds a dropped
session for its resume window, sending it no new attempt, then gives it up
and asks the executor's next session about its attempts, as in
[§10.5](#105-resumption).

An executor that lost its channel resumes by sending, as the first frame
on the new one, a `hello` that carries `resume: { sid, received }` for the
session it holds, signed as any `hello` is. A `welcome` whose `resumed` is
that `sid` resumes it: each side sends again what the other has not
received. A `welcome` whose `resumed` is `null` opens a new session: the
executor MUST end the one it held, keeping its attempts' outcomes for the
worker to ask about, and SHOULD NOT run an attempt of the old session
twice. A `welcome` whose `resumed` names another `sid` is a protocol error
(`VALIDATION`). An executor that holds a session longer than it intends to
wait MAY give it up and send a `hello` without `resume`.

After a refusal (`EXECUTOR_UNKNOWN`, `ISOLATION_REQUIRED`, a `SIGNATURE_*`
code, `REPLAYED`, `UNSUPPORTED_PROTOCOL`), an executor SHOULD wait before dialling again
rather than retry at once: the same `hello` is refused the same way.

*Informative:* the reference executor's diallers (`dialWebSocket`,
`dialTcp`) dial again after a dropped channel from 500 ms, doubling to
30 s with jitter, hold a dropped session for 60 s by default (a worker's
default resume window of 30 s, and 30 s more), and wait 30 s after a
refusal.

*Informative:* the reference worker claims only as many jobs as its
connected executors have free: for each executor, its `capacity.max` less
the attempts other workers run there (its last `capacity.inFlight`
beyond this worker's own at that moment) and this worker's attempts open
there now. With no executor connected it claims nothing.

## 11. Runs

A `RemoteRunner`'s run is sent as an invoke of `kind: "run"`, only to an
executor whose handshake lists the `run` feature and names the runner in
`runners`:

- it carries exactly one entry in `jobs`, whose `name` is the runner's id
  and whose `id` is the run's id;
- `run` is `{ runnerName, source, startedAt }`: the runner's display name,
  what triggered the run, and when;
- its `idempotencyKey` is `<namespace>:<runner id>:<run id>:<attempt>`,
  and the rules of [§7](#7-attempts-idempotency-fencing-and-redelivery)
  apply to it as to a job's.

A run's own messages travel either way as `message` (`run`, `attempt`,
`data`), and only on a session, in order. Stopping a run is a `cancel`.

## 12. Versions and extensions

- **The version** changes only for a change a version-1 peer could not
  survive. Everything else is an optional member or a feature.
- **A new member** MAY be added to any message; receivers ignore it
  ([§2](#2-messages)).
- **A new op** is answered `UNSUPPORTED_OP` by a receiver that does not
  implement it, and the sender records the capability absent and does
  without it.
- **A new feature** is a new key in `features`; absent, it is unsupported.
- **A new problem code** follows the code pattern, so it parses; a receiver
  that does not know it treats it as a transport error.
- **Strings on the wire do not change** within a version: ops, codes,
  feature names, header names, the `BJ1` magic and the canary's job name.

## 13. Transcripts

Real exchanges with the reference executor, made by a script with its clock
fixed at 2026-09-21T14:13:20Z and the secret
`example-secret-at-least-32-bytes-long`, so every signature here verifies.
Each shows the request, then the answer. The executor runs one handler,
`resize`, which reports progress 50, logs `resized` and returns
`{ "width": 640 }`.

<!-- BEGIN generated: transcripts -->

#### The handshake, unsigned: the public document

```http
GET /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-protocol: 1
```

```http
HTTP/1.1 200
bun-jobs-protocol: 1
cache-control: no-store
content-type: application/json

{"v":1,"op":"handshake","protocols":[1],"authenticated":null,"maxBatch":1,"maxDurationMs":300000,"now":1790000000000}
```

#### The handshake, signed: the full document, signed

```http
GET /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: hs-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=505b41badfb0071404425209f1fac5cf29f9d5448fe37c4d19b2e7f468f46567
```

```http
HTTP/1.1 200
bun-jobs-id: hs-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=08a069ce2e12407007481ae8c1dbb23342a53739e98b30dc6bf50b5c7e6293c2
cache-control: no-store
content-type: application/json

{"v":1,"op":"handshake","protocols":[1],"authenticated":true,"maxBatch":1,"maxDurationMs":300000,"now":1790000000000,"name":"media","runtime":"Bun/1.5.0","sdk":"@bunnery/jobs/remote","names":["resize"],"maxBodyBytes":1048576,"features":{"cancel":"v1","health":"v1","canary":"v1","replay-protection":"v1","progress-stream":"v1","stream-resume":"v1","sse-session":"v1","idempotency":"v1","fencing":"v1","attempt-status":"v1"},"secretHash":"57e1bd308b409f0cb94164c8c98724eea5daf830677d034c9353c6168a95fd2d"}
```

#### A unary invoke

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: inv-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=1b74427676184dbb2d2397b699801506e9db453652759771e48940c33241f429
content-type: application/json

{"v":1,"op":"invoke","id":"inv-1","kind":"job","now":1790000000000,"deadlineAt":1790000060000,"namespace":"app","queue":"media","worker":{"id":"w-1","key":"media-worker"},"jobs":[{"id":"42","name":"resize","data":{"src":"a.png"},"attempt":1,"maxAttempts":3,"timeoutMs":30000,"idempotencyKey":"app:media:42:1789999940000:0:1","fence":"tok-9f2c:1789999999000","delivery":1}]}
```

```http
HTTP/1.1 200
bun-jobs-id: inv-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=ba0cf0df2dd72aa079846539da61551fa6e17d7d61dfe1398d5cd4bcb1b62e8a
cache-control: no-store
content-type: application/json

{"v":1,"op":"invoke-result","id":"inv-1","now":1790000000000,"outcomes":[{"op":"result","job":"42","attempt":1,"fence":"tok-9f2c:1789999999000","durationMs":0,"progress":50,"logs":[{"at":1790000000000,"line":"resized"}],"status":"completed","result":{"width":640}}],"capacity":{"inFlight":0,"max":64,"accepting":true}}
```

#### The same attempt delivered again: answered from the record, not run

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: inv-2
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=2ca1d01a9fd719e1e8cf70cf6684548508cc57630bf36aa479d094ad1fff5408
content-type: application/json

{"v":1,"op":"invoke","id":"inv-2","kind":"job","now":1790000000000,"deadlineAt":1790000060000,"namespace":"app","queue":"media","worker":{"id":"w-1","key":"media-worker"},"jobs":[{"id":"42","name":"resize","data":{"src":"a.png"},"attempt":1,"maxAttempts":3,"timeoutMs":30000,"idempotencyKey":"app:media:42:1789999940000:0:1","fence":"tok-9f2c:1789999999000","delivery":2}]}
```

```http
HTTP/1.1 200
bun-jobs-id: inv-2
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=d9ff48b0ecf494443f865a57cc281b5cb1c6d5e53f6bbda375dc51d8d19b5708
cache-control: no-store
content-type: application/json

{"v":1,"op":"invoke-result","id":"inv-2","now":1790000000000,"outcomes":[{"op":"result","fence":"tok-9f2c:1789999999000","durationMs":0,"progress":50,"logs":[{"at":1790000000000,"line":"resized"}],"status":"completed","result":{"width":640},"job":"42","attempt":1}],"capacity":{"inFlight":0,"max":64,"accepting":true}}
```

#### A streamed invoke (Appendix B)

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
accept: text/event-stream, application/x-ndjson;q=0.5, application/json;q=0.1
bun-jobs-id: inv-3
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=240bd6f6a1f0230bff8e6b9ca6d0e9b027079f684a3cb28152c9ccb39a8c9e84
content-type: application/json

{"v":1,"op":"invoke","id":"inv-3","kind":"job","now":1790000000000,"deadlineAt":1790000060000,"namespace":"app","queue":"media","worker":{"id":"w-1","key":"media-worker"},"jobs":[{"id":"43","name":"resize","data":{"src":"a.png"},"attempt":1,"maxAttempts":3,"timeoutMs":30000,"idempotencyKey":"app:media:43:1789999940000:0:1","fence":"tok-9f2c:1789999999000","delivery":1}]}
```

```http
HTTP/1.1 200
bun-jobs-id: inv-3
bun-jobs-protocol: 1
cache-control: no-cache, no-transform
content-type: text/event-stream; charset=utf-8
x-accel-buffering: no

: open

id: 1
event: accepted
data: BJ1 1 0 6loi7IGan0VvAMQRuUmElmt6Vc-ImbWwZ5kFN3ygk-E {"op":"accepted","job":"43","attempt":1,"fence":"tok-9f2c:1789999999000","at":1790000000000}

id: 2
event: progress
data: BJ1 2 0 ucsSFF1CBTbBnR3q40vsfu1vH5Zzacul2YSespkPDko {"op":"progress","job":"43","attempt":1,"pseq":1,"progress":50,"at":1790000000000}

id: 3
event: log
data: BJ1 3 0 5a0fw5dzwW2ugUs-KZzwqAjaDnzlnDbj7iW4MwcYJ5Q {"op":"log","job":"43","attempt":1,"level":"info","message":"resized","at":1790000000000}

id: 4
event: result
data: BJ1 4 0 -Dmy2VP_cpvAw8zo7CiEG73C7qZPneHHJgjYY6v8WKw {"op":"result","job":"43","attempt":1,"fence":"tok-9f2c:1789999999000","durationMs":0,"progress":50,"status":"completed","result":{"width":640},"at":1790000000000}

id: 5
event: close
data: BJ1 5 0 WFOJHJoP_v0LEgyK1JadLicOM5Q2yMUBEzgXyUt5QVA {"op":"close","code":"COMPLETE","at":1790000000000}
```

#### The stream asked for again after frame 2 (Appendix B)

```http
GET /bun-jobs?stream=inv-3 HTTP/1.1
host: executor.example.com
accept: text/event-stream, application/x-ndjson;q=0.5, application/json;q=0.1
bun-jobs-id: ra-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=5a0f2795a80e4302c4e873564f50b2a4310d143ad777ecb2aa9db9df2bcf1fd5
last-event-id: 2
```

```http
HTTP/1.1 200
bun-jobs-id: ra-1
bun-jobs-protocol: 1
cache-control: no-cache, no-transform
content-type: text/event-stream; charset=utf-8
x-accel-buffering: no

: open

id: 3
event: log
data: BJ1 3 0 5a0fw5dzwW2ugUs-KZzwqAjaDnzlnDbj7iW4MwcYJ5Q {"op":"log","job":"43","attempt":1,"level":"info","message":"resized","at":1790000000000}

id: 4
event: result
data: BJ1 4 0 -Dmy2VP_cpvAw8zo7CiEG73C7qZPneHHJgjYY6v8WKw {"op":"result","job":"43","attempt":1,"fence":"tok-9f2c:1789999999000","durationMs":0,"progress":50,"status":"completed","result":{"width":640},"at":1790000000000}

id: 5
event: close
data: BJ1 5 0 WFOJHJoP_v0LEgyK1JadLicOM5Q2yMUBEzgXyUt5QVA {"op":"close","code":"COMPLETE","at":1790000000000}
```

#### Status: one attempt done, one never seen

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: st-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=e13bdc3ad518c4b90bb68f4aa2bda6c2c77d167bb94918701008908ba1da07c1
content-type: application/json

{"v":1,"op":"status","id":"st-1","jobs":[{"queue":{"ns":"app","queue":"media"},"job":"42","attempt":1},{"queue":{"ns":"app","queue":"media"},"job":"99","attempt":1}]}
```

```http
HTTP/1.1 200
bun-jobs-id: st-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=06129682be45b31ed58ba0de756ca3ea4b48cf7c88a50d0c6d65c420b431d925
cache-control: no-store
content-type: application/json

{"v":1,"op":"status-result","id":"st-1","jobs":[{"queue":{"ns":"app","queue":"media"},"job":"42","attempt":1,"state":"done","outcome":{"op":"result","fence":"tok-9f2c:1789999999000","durationMs":0,"progress":50,"logs":[{"at":1790000000000,"line":"resized"}],"status":"completed","result":{"width":640}}},{"queue":{"ns":"app","queue":"media"},"job":"99","attempt":1,"state":"unknown"}],"at":1790000000000}
```

#### Cancel: nothing of that attempt runs here

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: c-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=9d965144bf40a682be2ec30f33c607cc543a848ff2df4c58569dca279af793fe
content-type: application/json

{"v":1,"op":"cancel","id":"c-1","jobs":[{"queue":{"ns":"app","queue":"media"},"job":"99","attempt":1}],"reason":"timeout"}
```

```http
HTTP/1.1 200
bun-jobs-id: c-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=b7a1110ed50e61ab415835d9725fa289248de5ae45115d9c680d484883522118
cache-control: no-store
content-type: application/json

{"v":1,"op":"cancel-result","id":"c-1","jobs":[{"queue":{"ns":"app","queue":"media"},"job":"99","attempt":1,"cancelled":false}],"at":1790000000000}
```

#### Ping

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: p-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=4cd75349fc207a4783ff7be7b93c7a047c4c2e00643d06a1e0db36d3cc5b3861
content-type: application/json

{"v":1,"op":"ping","id":"p-1"}
```

```http
HTTP/1.1 200
bun-jobs-id: p-1
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=5975ae7779230a6007331b46996df3e2293a088bad6eaa5b96a5f4ef06a28a02
cache-control: no-store
content-type: application/json

{"v":1,"op":"pong","id":"p-1","capacity":{"inFlight":0,"max":64,"accepting":true},"at":1790000000000}
```

#### Refused: signed with another key

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: p-2
bun-jobs-protocol: 1
bun-jobs-signature: t=1790000000,v1=b0c18691ab24269a7dfc166373133cd378a6ad58e261e193ddb63c014e77bed9
content-type: application/json

{"v":1,"op":"ping","id":"p-2"}
```

```http
HTTP/1.1 401
bun-jobs-protocol: 1
cache-control: no-store
content-type: application/problem+json

{"type":"urn:bun-jobs:error:SIGNATURE_INVALID","title":"Signature invalid","status":401,"code":"SIGNATURE_INVALID","detail":"The signature matches no configured key"}
```

#### Refused: a protocol version it does not speak

```http
POST /bun-jobs HTTP/1.1
host: executor.example.com
bun-jobs-id: p-3
bun-jobs-protocol: 2
bun-jobs-signature: t=1790000000,v1=6d19e1fa3d4cdf3c033fab4f9afa719e595f25ea6894977f474cf07149942164
content-type: application/json

{"v":1,"op":"ping","id":"p-3"}
```

```http
HTTP/1.1 400
bun-jobs-protocol: 1
cache-control: no-store
content-type: application/problem+json

{"type":"urn:bun-jobs:error:UNSUPPORTED_PROTOCOL","title":"Unsupported protocol version","status":400,"code":"UNSUPPORTED_PROTOCOL","detail":"This executor speaks protocol 1","supported":[1]}
```

#### Readiness

```http
GET /bun-jobs/readyz HTTP/1.1
host: executor.example.com
```

```http
HTTP/1.1 200
bun-jobs-protocol: 1
cache-control: no-store
content-type: application/json

{"ready":true}
```

<!-- END generated: transcripts -->

## Appendix A: the `http` binding

### A.1 Requests

| Request | Answer |
|---|---|
| `GET <url>` | the handshake ([§4](#4-the-handshake)) |
| `POST <url>`, `op` `invoke` | `invoke-result`: one outcome per job |
| `POST <url>`, `op` `cancel`, `ping`, `health`, `status` | `cancel-result`, `pong`, `health-result`, `status-result` |
| `GET <url>/healthz` | `200 {"ok":true}`: the process answers. Unauthenticated, discloses nothing |
| `GET <url>/readyz` | `200 {"ready":true}`, or `503` with `reason` `busy`, `checks-failed` or `draining`. Unauthenticated |

- Every `POST` MUST carry `bun-jobs-signature`, and SHOULD carry
  `content-type: application/json`, `bun-jobs-protocol` (an executor
  without one assumes nothing about the version but what the body's `v`
  says) and `bun-jobs-id`, equal to the body's `id`.
- An executor MUST check, in order: the protocol header
  (`UNSUPPORTED_PROTOCOL`), the size (`TOO_LARGE`), the signature
  ([§3.2](#32-verifying)), the JSON and its schema (`VALIDATION`), then the
  `op` (`UNSUPPORTED_OP`). An executor accepts only request ops: a
  response's op re-signed as a request is `UNSUPPORTED_OP`.
- Every answer to an authenticated request is signed as a response and
  carries `bun-jobs-id`. Answers carry `cache-control: no-store`.
- `/healthz` and `/readyz` answer under the executor's URL; an executor
  SHOULD also answer them at its server's root, for a platform's probes.

### A.2 What sits in front of it

The signature covers the exact body bytes, so whatever serves the executor
MUST hand it the request body unread and undecoded: no body parser, no
`content-encoding` decoding. A host's own body limit applies before
`maxBodyBytes`.

An `http` invoke is answered only when its jobs end, so the connection is
silent for as long as the job runs. Every proxy, load balancer and server
idle timeout on the way MUST be longer than the longest attempt, or the
answer is cut: the worker then asks `status`
([§7.3](#73-redelivery)).

### A.3 Liveness

Nothing arrives during an `http` attempt, so a worker cannot tell a slow
job from an executor that stopped (a process that hangs, or one paused by
its platform, behind a connection that stays open). Such an attempt is
seen to be lost only when its time runs out ([§5](#5-invoking-jobs)). Use
`http-stream` or a session where that matters: their heartbeats show it
within a few keepalive intervals.

## Appendix B: the `http-stream` binding

### B.1 Asking for a stream

A worker asks for a streamed answer by sending the ordinary invoke `POST`
([Appendix A](#appendix-a-the-http-binding)) with:

```text
accept: text/event-stream, application/x-ndjson;q=0.5, application/json;q=0.1
```

An executor that advertises `progress-stream` MUST then answer `200` with a
stream: Server-Sent Events (`text/event-stream`) by default, or NDJSON
(`application/x-ndjson`) when the request prefers it. An executor that
cannot stream answers the unary `invoke-result`, which the worker MUST
accept. A refusal before the stream starts (a bad signature, a bad body) is
the unary problem of [§9](#9-problems).

The stream's answer carries `bun-jobs-protocol` and `bun-jobs-id` but no
`bun-jobs-signature`: each frame is MAC'd instead.

### B.2 The frames

Each frame is a text frame ([§10.2](#102-the-text-frame)) with `sid` the
invoke's `id`, `dir` `e`, `seq` from 1 and `ack` 0 (the worker sends
nothing back on it). On SSE each frame is one event:

```text
id: <seq>
event: <op>
data: <the whole frame line>
```

On NDJSON each frame is one line.

**The first-frame rule.** An SSE stream MUST begin with the comment
`: open` (followed by a blank line), written at once. Several servers send
no complete header block until the first body byte, and several clients do
not deliver the response until the headers arrive; without it, a job that
reports nothing for a while looks like an executor that never answered.

The frames, in order:

1. `accepted` for each job as it starts (`duplicate: true` when it is a
   delivery of an attempt already running here), or its `rejected`;
2. `progress` (with `pseq`, its own counter from 1) and `log` as the job
   makes them;
3. `heartbeat` at least every interval the executor keeps (*informative:*
   5 seconds by default), listing what runs;
4. each job's `result`, `fail` or `rejected`;
5. `close` `COMPLETE`, once every job has its outcome.

A worker MUST verify each frame's MAC and sequence before applying it, and
MUST NOT settle a job from a frame that does not verify. A stream that
ends without `close` `COMPLETE` was cut.

### B.3 Asking for it again

When a stream is cut and the executor advertises `stream-resume`, the
worker MAY ask for the rest:

```text
GET <url>?stream=<invoke id>
last-event-id: <the last seq it verified>
accept: text/event-stream, application/x-ndjson;q=0.5, application/json;q=0.1
bun-jobs-id: <a new id>
bun-jobs-signature: <the base below, signed as a request body>
```

The signed base is four lines:

```text
"BJ1-REATTACH" LF stream LF last LF id
```

with `last` `0` when `last-event-id` is empty. The query and the header are
under the MAC, so a request changed on the way is refused
(`SIGNATURE_INVALID`). The executor answers with the frames after `last`, in
the same format and with the same `seq` numbers, or `404`
`ATTEMPT_UNKNOWN` when this instance no longer holds the stream. The worker
then asks `status` ([§8.2](#82-status)).

*Informative:* the reference executor keeps a stream's frames in memory, on
the instance that ran it, for a minute after it ends, at most 1 MiB of
frames per stream (the oldest dropped first, after which a re-attach from
before them is refused) and 1,024 streams. A reader that stops reading is
cut once 8 MiB are queued for it, and re-attaches; the attempts keep
running either way.

### B.4 Liveness

A worker SHOULD treat a stream that delivers nothing, not even a
heartbeat, for a few intervals as cut. *Informative:* the reference worker
waits 2.5 keepalive intervals, then re-attaches and asks `status`
together, waiting at most one interval for each, and ends as lost an
attempt the executor confirmed and then answers neither for.

### B.5 Buffering on the way

A proxy that holds a response back until it ends turns a stream into one
late answer. A worker SHOULD find out before relying on a stream: send the
canary ([§8.4](#84-health-and-the-canary)) as a streamed invoke and check
that its progress frames arrive apart, not together with its outcome. When
they arrive together, the path buffers, and the worker SHOULD ask for unary
answers instead, and check again later. An executor SHOULD set
`cache-control: no-cache, no-transform` and `x-accel-buffering: no` on a
stream, which some proxies honour.

## Appendix C: the `ws` binding

A session ([§10](#10-sessions-and-text-frames)) over one WebSocket
(RFC 6455), dialled by the worker. `ws-reverse`, the executor dialling a
worker that listens, is [C.6](#c6-ws-reverse-the-executor-dials-in).

### C.1 The upgrade

The worker opens the socket with a `GET` to the executor's URL (`wss:`; `ws:`
only to a loopback address; or over a Unix socket), carrying:

```text
sec-websocket-protocol: bun-jobs.v1
bun-jobs-protocol: 1
bun-jobs-id: <a new id>
bun-jobs-signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
```

The signature is a bodyless request's ([§3.1](#31-the-signature-header)):
over `t "." "q" "." id`, with `id` the upgrade's `bun-jobs-id`. An
executor MUST verify it, with its replay window and its nonce cache, before
it accepts the upgrade, and MUST answer:

- `401` with a problem (`SIGNATURE_MISSING`, `SIGNATURE_INVALID`,
  `SIGNATURE_TIMESTAMP` or `REPLAYED`) when it fails;
- `400` `UNSUPPORTED_PROTOCOL` when `bun-jobs.v1` is not offered;
- `101` with `sec-websocket-protocol: bun-jobs.v1` otherwise.

A worker MUST NOT send a frame on a socket whose `101` did not agree
`bun-jobs.v1`. A worker MUST sign a new upgrade for each socket it opens,
resumes included.

### C.2 Messages

Each text frame of [§10.2](#102-the-text-frame) is one WebSocket **text**
message, the line without a trailing newline. The first message on a
socket is the worker's `hello`. A binary message is a protocol error: the
receiver closes the socket with `4400`.

The largest message a side takes is the executor's `welcome.maxMessageBytes`
for what the worker sends. A sender MUST NOT send a larger one: it refuses
the frame itself (a worker fails the attempt with a message-too-large
error), since some servers close a socket that receives one without a code
the sender can read.

### C.3 Close codes

A side that ends a socket SHOULD close it with the code of its reason, and
the close reason text of the session's `close` code when it has one:

| Code | Reason | Meaning |
|---|---|---|
| `1000` | `COMPLETE`, or none | The session ended as agreed |
| `4400` | `UNSUPPORTED_PROTOCOL`, `SEQUENCE_GAP`, `VALIDATION` | A message the protocol does not allow |
| `4401` | `SIGNATURE_*`, `REPLAYED` | A signature failed |
| `4403` | `EXECUTOR_UNKNOWN`, `ISOLATION_REQUIRED` | The listening worker does not accept this executor: its name, or the isolation it declares ([§10.8](#108-executors-that-dial-in)) |
| `4408` | `LIVENESS` | The peer was silent past the liveness timeout |
| `4409` | `SUPERSEDED` | A resume on another socket took the session over ([§10.5](#105-resumption)) |
| `4413` | `TOO_LARGE`, `FRAME_TOO_LARGE` | A message over the largest the other side takes |
| `4429` | `BUSY` | At capacity, or a frame could not be queued |
| `4503` | `DRAINING` | The executor is draining |

A receiver MUST NOT settle anything from a close code alone: what was sent
before the close is in the frames, and what was not is asked about
([§10.5](#105-resumption), [§8.2](#82-status)).

### C.4 Liveness and back-pressure

WebSocket pings are not the protocol's liveness: a side MUST judge the
peer by the session's frames ([§10.4](#104-keeping-a-session-alive)).
*Informative:* a peer that stops reading can leave a socket that still
reports itself open, which only the session's own heartbeats reveal.

A sender SHOULD bound what a socket holds unsent and wait for it to drain
above the bound. A frame the socket refuses outright is not on its way: the
sender MUST treat the socket as dead (close `4429`) and resume, never carry
on as if the frame was sent.

### C.5 Resumption

A dropped socket is resumed by a new socket with a new signed upgrade,
whose `hello` carries `resume` ([§10.5](#105-resumption)). The new socket
MUST reach the executor instance that holds the session for the resume to
succeed; otherwise the executor answers `resumed: null`.

### C.6 `ws-reverse`: the executor dials in

The same binding with the roles of the connection swapped, for a worker
that listens ([§10.8](#108-executors-that-dial-in)): the executor opens
the socket to the worker's address (`wss:`; `ws:` only to a loopback
address; or over a Unix socket), offering the subprotocol `bun-jobs.v1`,
and sends the first frame, its `hello`.

- The upgrade is not signed: the `hello` is, and the worker MUST verify it
  before it sends or accepts anything else. A worker answers an upgrade
  that does not offer the subprotocol with `400`, a request to another
  path with `404`, and a request that is not an upgrade with `426`.
- Messages, close codes, liveness and back-pressure are as in C.2 to C.4.
  A worker refuses an executor it does not accept with close `4403`
  (`EXECUTOR_UNKNOWN`, or `ISOLATION_REQUIRED` for the isolation it
  declares), and closes every socket with `4503` when it stops.
- A dropped socket is resumed by the executor, on a new socket to the
  worker that holds the session: `welcome.resumeAt` when the worker gave
  one, else the address it dialled.
- The executor MAY send headers of its own with the upgrade, for a proxy
  on the way; the worker gives them no weight.

*Informative:* the reference worker gateway (`createWorkerGateway`) serves
the workers of several queues on one application's server, each at
`<basePath>/queues/<queue>` (the queue's name percent-encoded). An upgrade
to a queue it does not serve is answered `404`, one that does not offer
`bun-jobs.v1` `400` (`VALIDATION`), and, once the gateway is closed, one
to any queue `503` (`DRAINING`); a request that is not an upgrade is
answered `426`, or `404` for a queue it does not serve. `GET
<basePath>/healthz` answers `200` with `{ "status": "ok", "queues": {
"<queue>": { "sessions": n } } }`, and `503` with `{ "status": "closed" }`
once the gateway is closed.

## Appendix D: the `tcp` binding

A session ([§10](#10-sessions-and-text-frames)) over a byte stream, in
binary frames ([§10.6](#106-the-binary-frame)). The worker dials (on
`tcp`), or listens and the executor dials (on `tcp-reverse`,
[D.5](#d5-executors-that-dial-in-tcp-reverse)):

| URL | Channel | Confidential |
|---|---|---|
| `tcp+tls://host:port` | TLS | yes |
| `tcp://host:port` | plain TCP | only to a loopback address (`127.0.0.0/8`, `::1`, `localhost`); otherwise the session is sealed ([§10.7](#107-sealing)) |
| `unix:///path` | a Unix socket | yes |

A port left out is 7443. The URL has no credentials, path, query or
fragment.

### D.1 Framing

Each side's first 8 bytes are the preface `BJRP/1` CR LF (`42 4A 52 50 2F
31 0D 0A`); a side that reads anything else MUST close the connection.
Then each frame is sent as a 4-byte unsigned length followed by the frame:

```text
stream = preface *( length frame )
length = uint32 big-endian, the frame's size in bytes
```

A length above the receiver's limit (16 MiB unless it says otherwise in
`maxMessageBytes`), or below a frame's smallest size (64 bytes), closes
the connection. The dialler's first frame is `hello`, the dialled side's
`welcome`.

### D.2 TLS and Unix sockets

On TLS, both sides offer the ALPN protocol `bun-jobs/1`. A worker MAY
accept a connection on which no protocol was negotiated (a TLS terminator
on the way), and MUST refuse one on which another was. The executor MAY
require a client certificate (mutual TLS). A Unix socket's access control
is its file's permissions.

### D.3 Opening, refusing and closing

The executor refuses a `hello` ([§10.1](#101-opening)) by closing the
connection. TCP carries no close reason, so for a `hello` it verified it
first sends the refusal frame in the `welcome`'s place; for one it could
not verify it sends nothing, and the worker reads a connection that closed
before its `welcome`. A side that ends the
session sends `close` ([§10.4](#104-keeping-a-session-alive)) when it can,
then half-closes the connection (sends FIN and keeps reading), so the
frames it sent still arrive; the peer closes on reading the end of the
stream.

A dropped connection is resumed ([§10.5](#105-resumption)) on a new
connection, with its own preface, `hello` and `welcome`. Every frame the
session sends again takes a new `pn`
([§10.3](#103-sequence-and-acknowledgement)) and, on a sealed session, is
sealed again with the session's keys.

### D.4 Liveness

The session's `heartbeat` and `ping` are the liveness check. TCP
keep-alive is a backstop only. *Informative:* the reference
implementations turn it on at 10 seconds, and turn Nagle's algorithm off.
An executor behind a load balancer that cannot speak the protocol answers
`/healthz` and `/readyz` over HTTP on a port of its own.

### D.5 Executors that dial in (`tcp-reverse`)

The worker listens on a `tcp+tls:`, `tcp:` or `unix:` address, and each
executor dials it ([§10.8](#108-executors-that-dial-in)): one connection is
one session, framed as in [D.1](#d1-framing), with the executor's `hello`
first and the worker's `welcome` after it. Both sides offer ALPN
`bun-jobs/1` on TLS ([D.2](#d2-tls-and-unix-sockets)); the worker MAY ask
for a client certificate.

Whether the session is sealed is agreed as in [§10.1](#101-opening), the
executor being the dialler: it asks for a seal when the address it dials
is not confidential by the table above, and the worker seals when asked,
or when it listens on plain TCP on an address that is not a loopback one
(`0.0.0.0` included), whatever the executor asked.

The worker refuses as the executor does in [D.3](#d3-opening-refusing-and-closing):
for a `hello` it verified, the refusal frame (a `close` at `seq` 0 with the
code, MAC'd under the hello's nonce with the key that verified it, `dir`
`g`) in the `welcome`'s place, then the connection's end; for one it could
not verify, the end of the connection alone. An executor that lost its
connection dials again and resumes ([§10.5](#105-resumption)), redialling
`resumeAt` first when the `welcome` gave one.

The executor's side is [§10.8](#108-executors-that-dial-in)'s, over the
binary frame: it resumes with `hello.resume` on a new connection, and
after a refusal it waits before dialling again. The refusal frame is how a
refusal reaches it, since TCP carries no close code: its `code` is the
refusal's. An executor that asked for a seal and receives a `welcome`
without `seal: true` MUST end the session, as any dialler does
([§10.1](#101-opening)).

## Appendix E: the `udp` binding (experimental)

*Experimental.* This binding is new, tested on loopback only, and its
secure channel is this protocol's own (the binary frame's MAC and
AES-256-GCM sealing, [§10.6](#106-the-binary-frame) and
[§10.7](#107-sealing)) rather than DTLS: it wants review before it carries
anything that matters. It has no path-MTU discovery and no forward
secrecy (the session keys come from the shared secret). An executor MUST
NOT assume a worker speaks it.

A session ([§10](#10-sessions-and-text-frames)) over UDP datagrams, in
binary frames. The worker dials `udp://host:port` (a port left out is
7443; no credentials, path, query or fragment). The session itself is
made reliable and ordered, as below: the datagrams are neither.

### E.1 Datagrams

- **One frame per datagram**, never two and never part of one. A datagram
  is at most the sender's `maxDatagramBytes`: 1,200 by default (it crosses
  any path that carries IPv6), at most 1,452. A receiver MUST accept up to
  1,452 bytes whatever its own setting, and drops a larger one.
- **`connId`**: every datagram of a connection carries the same 8-byte
  connection id, which the dialler draws at random for each `hello`. The
  dialled side tells its connections apart by it, not by the source
  address, so a session survives the dialler's address changing (a NAT
  rebinding): a datagram that opens under the session's keys moves the
  session's replies to the address it came from.
- **Always sealed after the handshake**, loopback included: a UDP path is
  never treated as confidential. The `hello` asks for `seal: true`, and the
  dialled side seals.
- **Packet numbers**: every datagram takes a new `pn`, a retransmission
  included, so a sealed frame is never sealed twice under one nonce. The
  receiver keeps a window of the last 1,024 packet numbers and drops a
  datagram whose `pn` it has seen, or that is 1,024 or more below the
  highest it has seen, in place of [§10.3](#103-sequence-and-acknowledgement)'s
  strictly increasing rule.
- **A datagram that does not open** (a wrong MAC or tag, another
  connection's `connId`, a seen `pn`) is dropped without an answer, and
  counted. Answering would tell a sender which of its forgeries came
  close.

### E.2 Opening

The `hello` is a `HANDSHAKE` frame with a fresh `connId`, its JSON
payload padded with trailing spaces (inside the MAC'd bytes) so the
datagram is exactly 1,200 bytes. The dialled side ignores a `hello`
datagram shorter than 1,200 bytes, and its `welcome` (or refusal) is no
larger than the `hello` it answers: an answer is never larger than what
asked, so a forged source address gains nothing.

The dialler sends the same `hello` datagram again (the same bytes, so the
same nonce) after 1, 2 and 4 seconds while no `welcome` has verified. The
dialled side answers a `hello` it has already answered with the same
`welcome` datagram again, and opens nothing new.

The `welcome` carries `resetToken` (E.5). Resumption
([§10.5](#105-resumption)) opens a new connection: a new `connId`, a new
padded `hello` with `resume`.

### E.3 Reliability

Every sequenced message is delivered once and in order, as on a stream:

- **Fragments**: a message larger than one datagram is cut into
  fragments before sealing. Each fragment takes its own `seq`, so a
  message of *n* fragments takes *n* consecutive numbers, carrying
  `fragIndex` 0 to *n*−1 and `fragCount` *n*. The receiver joins them in
  `seq` order and reads the message once its last fragment has arrived. A
  message is at most the session's `maxMessageBytes` once joined (64 KiB
  by default on the worker, at most 256 KiB); a fragment out of its
  message's order, or a joined message over the bound, ends the session.
- **Acknowledgement**: `ack` is the highest `seq` delivered in order, as on
  a stream. `sack` adds the 64 numbers after it: bit *i* (bit 0 the least
  significant of the last 4 bytes, bit 32 the least significant of the
  first 4) set means `ack` + 1 + *i* has arrived and is held. A sender
  stops sending again what either acknowledges. A receiver sends a bare
  `ack` within 50 ms of a sequenced datagram, whether new or a repeat, so
  a lost acknowledgement is repaired too. It holds at most 256 fragments
  past a missing one, and drops later ones.
- **Retransmission**: a fragment not acknowledged within the
  retransmission timeout is sent again (a new `pn`). The timeout follows
  RFC 6298 from round trips measured on fragments acknowledged at their
  first sending: 1 second at first, never under 200 ms nor over
  10 seconds, doubled each time it expires. A fragment sent 9 times (8
  retransmissions) and never acknowledged ends the transport, and the
  session is resumed if it can be. Fragments held past a missing one for
  30 seconds do the same.
- **Window**: at most `window` fragments (32 by default, at most 256) are
  in flight before an acknowledgement. The window grows by one fragment
  for each window's worth acknowledged, up to its setting, and halves on a
  timeout. Nothing in the `welcome` advertises a window: a receiver holds
  up to 256 fragments ahead, which bounds every setting.
- **Unsequenced messages**: `heartbeat`, `ping`, `pong` and `progress` go
  at `seq` 0 when they fit in one datagram, are never sent again, and are
  delivered when they arrive: a lost one is replaced by the next. One too
  large for a datagram goes sequenced. `hello`, `welcome` and `ack` are
  unsequenced as on any binding.

### E.4 Liveness and health

The session's `heartbeat` and `ping` are the liveness check. NATs forget a
UDP flow after about 30 seconds, so a worker refuses a `udp` target whose
`heartbeat.keepaliveMs` is over 25,000. The dialled side forgets a
connection it has not heard from for 90 seconds (its session waits to be
resumed). A platform's health check cannot speak UDP, so the executor
answers `/healthz` and `/readyz` over HTTP on a TCP port of its own.

### E.5 Stateless reset

A dialled side that receives a datagram for a `connId` it does not hold
(it restarted, or another instance took the address) answers with one
`RESET` datagram, when the cause is at least as large: the 48-byte header
with only the `RESET` flag and the `connId` set (`version` 1,
`fragCount` 1, every other field 0), then the 16-byte token, then 32
random bytes, 96 bytes in all. It is neither MAC'd nor sealed: the token
is the proof.

The token is the first 16 bytes of `HMAC-SHA256(key, "reset" LF connId)`
under the dialled side's first key (the executor's on `udp`, the worker's
on `udp-reverse`), so any instance holding the secret computes the same
one without keeping state. The `welcome` carries it as
`resetToken` (unpadded base64url). A dialler that receives a `RESET` whose
`connId` and token match its connection's (compared in constant time)
ends the connection at once and resumes the session on a new one, rather
than retransmitting into silence; one whose token does not match is
dropped. The dialled side never acts on a `RESET`.

### E.6 Refusing and closing

The dialled side refuses a `hello` it verified with the refusal frame in
the `welcome`'s place, as on `tcp` ([D.3](#d3-opening-refusing-and-closing)),
and one it could not verify with nothing. UDP has no close of its own: a
side that ends the session sends `close`, and the other forgets the
connection.

### E.7 Executors that dial in (`udp-reverse`)

The worker listens on a `udp:` address, and each executor dials it
([§10.8](#108-executors-that-dial-in)): each connection id the executor
opens there is one session, in datagrams exactly as above, with the roles
of E.1 to E.6 taken by the executor as the dialler and the worker as the
dialled side. So:

- the executor's `hello` is the padded 1,200-byte `HANDSHAKE` datagram,
  with a fresh `connId`, `seal: true`, and its handshake document, which
  therefore MUST fit in that one datagram (1,120 bytes of JSON, the header
  and MAC aside); an executor whose document does not fit cannot use this
  binding;
- the worker answers with its `welcome`, no larger than the `hello`,
  carrying `resetToken` under the worker's first key, or with the refusal
  frame for a `hello` it verified ([D.5](#d5-executors-that-dial-in-tcp-reverse)'s
  rules), or with nothing;
- the worker routes by connection id, follows a NAT rebinding, forgets a
  connection silent for 90 seconds, and answers a datagram for a
  connection id it does not hold with one `RESET` (E.5);
- an executor that loses its connection (a `RESET` with the token its
  `welcome` carried, or frames never acknowledged) dials again on a new
  connection id and resumes with `hello.resume`, redialling `resumeAt`
  first when the `welcome` gave one.

The worker's `heartbeat.keepaliveMs` is at most 25,000 here too (E.4).

## Appendix H: not yet specified

Brokered transports (routing and capabilities) are not part of version 1
yet, and an executor MUST NOT assume a worker speaks them.

## Appendix F: HTTP/2 and HTTP/3

The `http` and `http-stream` bindings
([Appendix A](#appendix-a-the-http-binding),
[Appendix B](#appendix-b-the-http-stream-binding)) MAY run over HTTP/2 or
HTTP/3 instead of HTTP/1.1. Nothing on the wire changes: the same requests,
the same signatures over the same body bytes, the same answers and frames.
Only the HTTP version underneath does, so this appendix adds no message and
no feature string.

### F.1 Choosing the version

- The worker chooses. An executor that serves HTTP/2 SHOULD also serve
  HTTP/1.1 on the same port, so a worker that does not ask for HTTP/2 still
  reaches it.
- **HTTP/2 is negotiated in the TLS handshake** (ALPN `h2`), so a worker
  sends HTTP/2 only to an `https:` URL. The reference worker does not speak
  HTTP/2 in clear (h2c) at all.
- **h2c is for the executor's side only.** An executor MAY answer a client
  that opens a plain connection with the HTTP/2 preface (prior knowledge),
  for a front end that speaks h2c to its backend, such as Cloud Run's
  end-to-end HTTP/2. The worker reaches that front end over `https:`.
- **HTTP/3 runs over QUIC**, so the path between the two MUST carry UDP to
  the executor's port, and the executor MUST serve HTTP/3 there. An HTTP/3
  request is always encrypted.

### F.2 What changes on the way (informative)

- **Many invokes on one connection.** Over HTTP/2 or HTTP/3, concurrent
  invokes, streams and their re-attachments share one connection, each on a
  stream of its own. An `http-stream` answer is an ordinary response body,
  and its frames ([B.2](#b2-the-frames)) arrive as the job runs, as over
  HTTP/1.1.
- **The protocol's heartbeats are what keeps a path open.** Some load
  balancers do not count HTTP/2 `PING` frames toward their idle timer (AWS's
  Application Load Balancer is one), so a connection kept alive only by
  `PING`s is cut there. The `http-stream` heartbeats
  ([B.4](#b4-liveness)) are application data, and are counted.
- **A front end may change the version.** Some routers end HTTP/2 at the
  edge and forward HTTP/1.1 to the executor (Heroku's does). A worker's
  HTTP/2 then reaches only the router; the executor sees HTTP/1.1, which
  it MUST still serve.
- **No trailers are used.** Every answer's signature and status are in its
  headers and body, so nothing depends on HTTP trailers, which some servers
  cannot send.
- **Early data.** The reference implementations never send a request in
  TLS or QUIC early data (0-RTT). A replayed early-data request would still
  meet the executor's nonce cache ([§3.2](#32-verifying)).

### F.3 In the reference implementations (informative)

The target's `httpVersion` (`"1.1"`, `"2"` or `"3"`) sets the worker's
version. `serveHttp(executor, { http2: true })` serves HTTP/2 beside
HTTP/1.1, and `serveHttp(executor, { http3: true, tls })` serves HTTP/3 on
the UDP port of the same number, its TCP answers naming it in `Alt-Svc`;
with both, each request is answered on the version its client chose. Both
HTTP/2 and HTTP/3 are experimental in Bun, and so are these options. A
worker whose target sets `tls` (a private CA, a server name, a client
certificate) needs Bun 1.5.0 or later for HTTP/3; without `tls` any Bun
sends it.

## Appendix G: an informative `.proto` of the messages

*This appendix is informative.* It describes the messages of
[§2](#2-messages) as Protocol Buffers (proto3), for someone writing a gRPC
plugin, or an executor in a language whose tooling starts from a `.proto`.
It is not a binding, nothing in version 1 sends protobuf, and where this
file and the JSON Schemas in [`openapi.json`](openapi.json) disagree, the
schemas are right.

How it maps onto the JSON on the wire:

- Field names are snake case, and proto3's JSON mapping turns them into the
  lower camel case the wire uses (`deadline_at` is `deadlineAt`).
- `op` is a string, since its values (`invoke-result`, `health-result`)
  are not proto identifiers. Each message's comment names its `op`.
- Job data, results, progress, a run's message and an error's `cause` are
  any JSON value (`google.protobuf.Value`); `features` and a problem's
  `context` are objects (`google.protobuf.Struct`).
- Instants and durations are `int64`. **proto3's JSON mapping writes an
  `int64` as a string**, and the JSON wire needs a number: a bridge between
  the two MUST write them as numbers.
- **Unknown members are kept**, as [§2](#2-messages) requires: a bridge
  that parses JSON into these messages MUST carry the members it does not
  know (in an extension, or by passing the JSON through unchanged), or an
  executor behind it loses what a newer worker sends.
- The envelope's `v` and `id` (HTTP only) are fields of the messages that
  carry them on HTTP, and are left unset inside a session.

```proto
// The bun-jobs remote-worker protocol, version 1, as proto3.
// Informative: the JSON Schemas in openapi.json are normative.
syntax = "proto3";

package bun_jobs.v1;

import "google/protobuf/struct.proto";

// A queue: its namespace and name.
message QueueRef {
  string ns = 1;
  string queue = 2;
}

// One attempt of one job.
message JobRef {
  QueueRef queue = 1;
  string job = 2;
  uint32 attempt = 3;
}

// The worker that sent an invoke.
message WorkerRef {
  string id = 1;
  string key = 2;
}

message Capacity {
  uint32 in_flight = 1;
  uint32 max = 2;
  optional bool accepting = 3;
}

message JobParent {
  string queue = 1;
  string id = 2;
}

message InvokeJob {
  string id = 1;
  string name = 2;
  google.protobuf.Value data = 3;
  uint32 attempt = 4;
  optional uint32 max_attempts = 5;
  optional int64 created_at = 6;
  optional int64 priority = 7;
  optional int64 timeout_ms = 8;
  string idempotency_key = 9;
  string fence = 10;
  uint32 delivery = 11;
  optional string repeat_key = 12;  // null on the wire when unset
  optional JobParent parent = 13;   // null on the wire when unset
}

message Run {
  string runner_name = 1;
  string source = 2;
  int64 started_at = 3;
}

// op "invoke"
message Invoke {
  optional uint32 v = 1;
  string id = 2;
  string op = 3;
  optional string kind = 4;  // "job" (default) or "run"
  int64 now = 5;
  int64 deadline_at = 6;
  string namespace = 7;
  string queue = 8;
  repeated InvokeJob jobs = 9;
  optional Run run = 10;
  optional WorkerRef worker = 11;  // required on HTTP
  optional int64 at = 12;
}

message RemoteError {
  string name = 1;
  string message = 2;
  google.protobuf.Value code = 3;  // a string or a number
  optional string stack = 4;
  google.protobuf.Value cause = 5;
  google.protobuf.Struct data = 6;
}

message OutcomeLog {
  int64 at = 1;
  string line = 2;
}

// op "result": the attempt completed (status "completed").
message ResultOutcome {
  string job = 1;
  uint32 attempt = 2;
  string op = 3;
  string fence = 4;
  string status = 5;
  google.protobuf.Value result = 6;
  google.protobuf.Value progress = 7;
  optional double duration_ms = 8;
  repeated OutcomeLog logs = 9;
  optional int64 at = 10;
}

// op "fail": status "failed", "failed-fatal" or "handler-not-found".
message FailOutcome {
  string job = 1;
  uint32 attempt = 2;
  string op = 3;
  string fence = 4;
  string status = 5;
  RemoteError error = 6;
  optional int64 retry_after_ms = 7;
  google.protobuf.Value progress = 8;
  optional double duration_ms = 9;
  repeated OutcomeLog logs = 10;
  optional int64 at = 11;
}

// op "rejected": the attempt was not started.
message RejectedOutcome {
  string op = 1;
  string job = 2;
  uint32 attempt = 3;
  optional string fence = 4;
  string code = 5;
  optional int64 retry_after_ms = 6;
  optional int64 at = 7;
}

message Outcome {
  oneof outcome {
    ResultOutcome result = 1;
    FailOutcome fail = 2;
    RejectedOutcome rejected = 3;
  }
}

// op "invoke-result" (HTTP)
message InvokeResult {
  uint32 v = 1;
  string op = 2;
  string id = 3;
  int64 now = 4;
  repeated Outcome outcomes = 5;
  optional Capacity capacity = 6;
  optional int64 at = 7;
}

// op "accepted"
message Accepted {
  string op = 1;
  string job = 2;
  uint32 attempt = 3;
  string fence = 4;
  optional bool duplicate = 5;
  optional int64 at = 6;
}

// op "progress"
message Progress {
  string op = 1;
  string job = 2;
  uint32 attempt = 3;
  uint64 pseq = 4;
  google.protobuf.Value progress = 5;
  optional int64 at = 6;
}

// op "log"; level is "trace", "debug", "info", "warn", "error" or "fatal".
message Log {
  string op = 1;
  string job = 2;
  uint32 attempt = 3;
  string level = 4;
  string message = 5;
  optional int64 at = 6;
}

message RunningAttempt {
  string job = 1;
  uint32 attempt = 2;
  int64 since = 3;
}

// op "heartbeat"
message Heartbeat {
  string op = 1;
  repeated RunningAttempt running = 2;
  Capacity capacity = 3;
  optional int64 at = 4;
}

// op "cancel"; reason is "timeout", "lock-lost", "closing" or "cancelled".
message Cancel {
  optional uint32 v = 1;
  optional string id = 2;
  string op = 3;
  repeated JobRef jobs = 4;
  optional string reason = 5;
  optional int64 at = 6;
}

message CancelledJob {
  QueueRef queue = 1;
  string job = 2;
  uint32 attempt = 3;
  bool cancelled = 4;
}

// op "cancel-result" (HTTP)
message CancelResult {
  uint32 v = 1;
  string op = 2;
  string id = 3;
  repeated CancelledJob jobs = 4;
  optional int64 at = 5;
}

// op "status"
message Status {
  optional uint32 v = 1;
  optional string id = 2;
  string op = 3;
  repeated JobRef jobs = 4;
  optional int64 at = 5;
}

// A retained outcome: ResultOutcome or FailOutcome without job and attempt.
message AttemptStatus {
  QueueRef queue = 1;
  string job = 2;
  uint32 attempt = 3;
  string state = 4;  // "running", "done" or "unknown"
  optional Outcome outcome = 5;
}

// op "status-result"
message StatusResult {
  optional uint32 v = 1;
  optional string id = 2;
  string op = 3;
  repeated AttemptStatus jobs = 4;
  optional int64 at = 5;
}

// op "ping"
message Ping {
  optional uint32 v = 1;
  string op = 2;
  string id = 3;
  optional int64 at = 4;
}

// op "pong"
message Pong {
  optional uint32 v = 1;
  string op = 2;
  string id = 3;
  optional Capacity capacity = 4;
  optional int64 at = 5;
}

// op "health"
message Health {
  optional uint32 v = 1;
  string op = 2;
  string id = 3;
  optional int64 at = 4;
}

message HealthCheck {
  string id = 1;
  string status = 2;  // "pass" or "fail"
  optional string detail = 3;
}

// op "health-result"
message HealthResult {
  optional uint32 v = 1;
  string op = 2;
  string id = 3;
  bool ok = 4;
  optional Capacity capacity = 5;
  repeated HealthCheck checks = 6;
  optional int64 at = 7;
}

// op "handshake" (HTTP, the answer to a GET)
message Handshake {
  uint32 v = 1;
  string op = 2;
  repeated uint32 protocols = 3;
  optional bool authenticated = 4;
  optional string name = 5;
  optional string runtime = 6;
  optional string sdk = 7;
  repeated string names = 8;
  repeated string runners = 9;
  uint32 max_batch = 10;
  int64 max_duration_ms = 11;
  optional int64 max_body_bytes = 12;
  google.protobuf.Struct features = 13;
  optional string secret_hash = 14;
  int64 now = 15;
}

message Timing {
  optional int64 keepalive_ms = 1;
  optional int64 heartbeat_ms = 2;
}

message Want {
  optional int64 keepalive_ms = 1;
  optional int64 heartbeat_ms = 2;
  optional int64 ack_delay_ms = 3;
}

message Resume {
  string sid = 1;
  uint64 received = 2;
}

// op "hello": a session's first frame; role is "gateway" or "executor".
message Hello {
  string op = 1;
  uint32 v = 2;
  repeated uint32 protocols = 3;
  string role = 4;
  string nonce = 5;
  int64 t = 6;
  optional WorkerRef worker = 7;
  optional Want want = 8;
  optional Resume resume = 9;
  google.protobuf.Struct features = 10;
  optional string executor = 11;
  optional string name = 12;
  optional string runtime = 13;
  optional string sdk = 14;
  repeated string names = 15;
  repeated string runners = 16;
  optional uint32 max_batch = 17;
  optional int64 max_duration_ms = 18;
  optional int64 max_message_bytes = 19;
  optional Timing timing = 20;
  optional Capacity capacity = 21;
  optional bool seal = 22;
  optional int64 at = 23;
}

// op "welcome": the answer to hello.
message Welcome {
  string op = 1;
  uint32 v = 2;
  uint32 protocol = 3;
  string role = 4;
  string nonce = 5;
  optional string name = 6;
  optional string runtime = 7;
  optional string sdk = 8;
  repeated string names = 9;
  repeated string runners = 10;
  uint32 max_batch = 11;
  int64 max_duration_ms = 12;
  optional int64 max_message_bytes = 13;
  optional Timing timing = 14;
  Capacity capacity = 15;
  google.protobuf.Struct features = 16;
  optional Resume resumed = 17;
  optional string resume_at = 18;
  optional bool seal = 19;
  int64 now = 20;
  optional int64 at = 21;
  // The udp binding only (Appendix E.5): 16 bytes, unpadded base64url.
  optional string reset_token = 22;
}

// op "ack"
message Ack {
  string op = 1;
}

// op "close"
message Close {
  string op = 1;
  string code = 2;
  optional bool drain = 3;
  optional int64 retry_after_ms = 4;
  repeated uint32 supported = 5;
  optional int64 at = 6;
}

message ProblemIssue {
  string target = 1;
  string path = 2;
  string message = 3;
}

message ProblemDetails {
  string type = 1;
  string title = 2;
  uint32 status = 3;
  string code = 4;
  optional string detail = 5;
  optional string instance = 6;
  repeated ProblemIssue issues = 7;
  google.protobuf.Struct context = 8;
}

// op "problem"
message Problem {
  string op = 1;
  ProblemDetails problem = 2;
  bool fatal = 3;
  optional int64 at = 4;
}

// op "message": a run's own message.
message RunMessage {
  string op = 1;
  string run = 2;
  uint32 attempt = 3;
  google.protobuf.Value data = 4;
  optional int64 at = 5;
}

// One session message. A frame's MAC or seal, sequence and packet numbers
// (§10.2, §10.6) are the transport's, not part of the message.
message SessionMessage {
  oneof message {
    Hello hello = 1;
    Welcome welcome = 2;
    Invoke invoke = 3;
    Accepted accepted = 4;
    RejectedOutcome rejected = 5;
    Progress progress = 6;
    Log log = 7;
    Heartbeat heartbeat = 8;
    ResultOutcome result = 9;
    FailOutcome fail = 10;
    Cancel cancel = 11;
    Status status = 12;
    StatusResult status_result = 13;
    Ping ping = 14;
    Pong pong = 15;
    Health health = 16;
    HealthResult health_result = 17;
    Ack ack = 18;
    Close close = 19;
    Problem problem = 20;
    RunMessage run_message = 21;
  }
}

// The shape a gRPC plugin might take: the exchange operations as unary
// calls, and a session as one bidirectional stream. A plugin carries each
// message's signature or frame MAC in metadata or a wrapper of its own.
service RemoteExecutor {
  rpc GetHandshake(google.protobuf.Struct) returns (Handshake);
  rpc InvokeJobs(Invoke) returns (InvokeResult);
  rpc CancelAttempts(Cancel) returns (CancelResult);
  rpc GetStatus(Status) returns (StatusResult);
  rpc PingExecutor(Ping) returns (Pong);
  rpc CheckHealth(Health) returns (HealthResult);
  rpc OpenSession(stream SessionMessage) returns (stream SessionMessage);
}
```

## Appendix I: the `sse` binding

A session ([§10](#10-sessions-and-text-frames)) over plain HTTP/1.1, for a
path that carries ordinary requests and streamed answers but not
WebSockets. The executor's frames go on one long-lived event stream; the
worker's go as signed `POST`s. Every frame is a text frame
([§10.2](#102-the-text-frame)), MAC'd and numbered as on any session. An
executor that serves it lists the feature `sse-session`
([§4.2](#42-features)). A worker uses it only when its configuration asks
for it: never because of the feature alone.

**It works only where every request of a session reaches the process that
holds the session**: one long-lived instance, or routing that guarantees
it. Best-effort affinity is not enough.

### I.1 Opening

The worker opens a session with `POST <url>?session=open`, with
`accept: text/event-stream`. The body is the `hello` text frame, one line,
and the request is signed as any `POST` is ([§3.1](#31-the-signature-header)),
over that body. The executor MUST verify the signature first, answering
`401` as for any request when it fails, then the `hello` ([§10.1](#101-opening)).

- A `hello` it refuses is answered with the problem instead of a stream,
  signed: `401` for `SIGNATURE_INVALID`, `SIGNATURE_TIMESTAMP` or
  `REPLAYED`, `400` for `UNSUPPORTED_PROTOCOL` (with `supported`) or
  `VALIDATION`.
- Otherwise it answers `200`, `content-type: text/event-stream`, and the
  stream carries each of its frames as one event, the `welcome` first:

```text
id: <seq>
data: <the text frame>

```

The `id` is the frame's `seq` (`0` for `welcome` and a bare `ack`), for
reading the stream; a resuming worker echoes it in `Last-Event-ID`, which
is informative (I.3). An executor SHOULD
write a comment line (`: open`) at once, before the `welcome`, so the
answer's headers leave without waiting, and SHOULD send `cache-control:
no-cache, no-transform` and `x-accel-buffering: no`. Heartbeats are the
session's own frames ([§10.4](#104-keeping-a-session-alive)).

*Informative:* an executor that does not serve this binding answers the
open as an ordinary `POST`, `400` (the body is not JSON). A worker reads
any `400`, `404` or `405` to an open as the executor not serving the
binding.

### I.2 The worker's frames

Every frame the worker sends after `hello` goes in
`POST <url>?session=<sid>`, with `sid` the session's id: `welcome.resumed.sid`
when the `welcome` resumed a session, otherwise the id made of the two
nonces ([§10.2](#102-the-text-frame)). The body is one or more text frames,
each ended by LF except perhaps the last; a receiver ignores empty lines
and a CR before an LF. The request is signed in the envelope's body form
([§3.1](#31-the-signature-header)) over the bytes

```text
base = "BJ1-SESSION" LF sid LF body
```

so the session's id is under the MAC: knowing it is not enough to post a
frame into a session. The executor MUST verify the signature, with its
replay window and nonce cache, before it reads a frame, and answer `401`
when it fails. Then:

- `204` once the frames are taken, in the order of the body;
- `409` `SESSION_ELSEWHERE`, signed, when this process holds no session
  with that id;
- `413` `TOO_LARGE` for a body above `maxBodyBytes`.

A worker MUST NOT send a session's next `POST` before the one before it is
answered, so frames never overtake each other; what it sends meanwhile
goes together in the next one. A `POST` that fails for any other reason
ends the channel: the frames it carried are in the session's outbox, and
are sent again on resumption.

### I.3 Resumption and fallback

A dropped event stream is resumed through the session layer alone
([§10.5](#105-resumption)): a new `POST ?session=open` whose `hello`
carries `resume`. A worker SHOULD send `Last-Event-ID` on that open, set
to the hello's `resume.received` (the `id` of the last event the session
took in order), as an event stream's client would; it is informative. The
signature does not cover it, so an executor MUST NOT act on it: what it
sends again follows `resume.received` in the signed `hello`. An open
without `resume` carries no `Last-Event-ID`. An executor keeps a session
whose stream dropped routable, for a resume and for any `POST` still on
its way, while it keeps the session ([§10.5](#105-resumption)).

A worker that receives a verified `409` `SESSION_ELSEWHERE` MUST end the
session without resuming it, settle its attempts with `status` over the
`http` binding ([§8.2](#82-status)), and SHOULD send new work over
`http-stream` ([Appendix B](#appendix-b-the-http-stream-binding)): the
executor's host spreads requests over instances, and sessions cannot work
there. *Informative:* the reference worker does so once, logs a warning,
and does not try the binding again until it restarts.

## Appendix V: test vectors

Known answers, generated from the reference implementation and checked
against an independent HMAC each time they are generated. An implementation
in any language can check its signer and its frame codec against these
without running Bun.

<!-- BEGIN generated: vectors -->

### V.1 The HTTP signature

Every MAC is HMAC-SHA256 keyed with the UTF-8 bytes of the secret; `t` is 1790000000. `payload` and `body` are JSON string literals here, so their quotes and escapes are not part of the bytes.

**A request with a body**

```text
secret:    example-secret-at-least-32-bytes-long
direction: request (q)
t:         1790000000
body:      "{\"v\":1,\"op\":\"ping\",\"id\":\"p-1\"}"
payload:   "1790000000.q.{\"v\":1,\"op\":\"ping\",\"id\":\"p-1\"}"
header:    t=1790000000,v1=4cd75349fc207a4783ff7be7b93c7a047c4c2e00643d06a1e0db36d3cc5b3861
```

**A response with a body**

```text
secret:    example-secret-at-least-32-bytes-long
direction: response (r)
t:         1790000000
body:      "{\"v\":1,\"op\":\"pong\",\"id\":\"p-1\"}"
payload:   "1790000000.r.{\"v\":1,\"op\":\"pong\",\"id\":\"p-1\"}"
header:    t=1790000000,v1=e9bba744e991193b0dd84a12e96c2d99aacc15307d76d70f36194be6917d9c2b
```

**A bodyless request (the signed handshake)**

```text
secret:    example-secret-at-least-32-bytes-long
direction: request (q)
t:         1790000000
id:        hs-1
payload:   "1790000000.q.hs-1"
header:    t=1790000000,v1=505b41badfb0071404425209f1fac5cf29f9d5448fe37c4d19b2e7f468f46567
```

**A re-attach: the base, signed as a body (Appendix B)**

```text
secret:    example-secret-at-least-32-bytes-long
direction: request (q)
t:         1790000000
body:      "BJ1-REATTACH\ninv-3\n2\nra-1"
payload:   "1790000000.q.BJ1-REATTACH\ninv-3\n2\nra-1"
header:    t=1790000000,v1=5a0f2795a80e4302c4e873564f50b2a4310d143ad777ecb2aa9db9df2bcf1fd5
```

**A rotation list: the first key signs**

```text
secrets:   new-secret-at-least-thirty-two-bytes , example-secret-at-least-32-bytes-long   (the first signs)
direction: request (q)
t:         1790000000
body:      "{\"v\":1,\"op\":\"ping\",\"id\":\"p-1\"}"
payload:   "1790000000.q.{\"v\":1,\"op\":\"ping\",\"id\":\"p-1\"}"
header:    t=1790000000,v1=994d323bde180b9ade57c70308a04280ff437f78cefd6854fbcf09db9a434fb0
```

### V.2 The handshake's `secretHash`

The lower-case hex SHA-256 of the UTF-8 bytes of the first key:

```text
secret:     example-secret-at-least-32-bytes-long
secretHash: 57e1bd308b409f0cb94164c8c98724eea5daf830677d034c9353c6168a95fd2d
```

### V.3 The text frame

Secret `bun-jobs-test-secret`. `frame = "BJ1" SP seq SP ack SP mac SP json`, `mac = base64url-unpadded(HMAC-SHA256(key, "BJ1" LF sid LF dir LF seq LF ack LF json))`. Strings are JSON string literals; `\n` in `macInput` is one line feed.

Frames a receiver accepts:

**hello, from a dialling gateway: sid "-", seq 0**

```text
sid:      "-"
dir:      g
seq, ack: 0, 0
json:     "{\"op\":\"hello\",\"v\":1,\"protocols\":[1],\"role\":\"gateway\",\"nonce\":\"q3JtZ2FfZ3c0bE1uUXpXRA\",\"t\":1790000000,\"at\":1790000000000}"
macInput: "BJ1\n-\ng\n0\n0\n{\"op\":\"hello\",\"v\":1,\"protocols\":[1],\"role\":\"gateway\",\"nonce\":\"q3JtZ2FfZ3c0bE1uUXpXRA\",\"t\":1790000000,\"at\":1790000000000}"
mac:      C258hBbMUyQO6L0eAXefTt9IyYIMsysGGIaNRDeAyic   (hex 0b6e7c8416cc53240ee8bd1e01779f4edf48c9820cb32b0618868d443780ca27)
frame:    "BJ1 0 0 C258hBbMUyQO6L0eAXefTt9IyYIMsysGGIaNRDeAyic {\"op\":\"hello\",\"v\":1,\"protocols\":[1],\"role\":\"gateway\",\"nonce\":\"q3JtZ2FfZ3c0bE1uUXpXRA\",\"t\":1790000000,\"at\":1790000000000}"
```

**welcome, from the executor: sid is the hello's nonce, seq 0**

```text
sid:      "q3JtZ2FfZ3c0bE1uUXpXRA"
dir:      e
seq, ack: 0, 0
json:     "{\"op\":\"welcome\",\"v\":1,\"protocol\":1,\"role\":\"executor\",\"nonce\":\"Ym9iX2V4ZWN1dG9yX25vbg\",\"names\":[\"resize-image\"],\"maxBatch\":25,\"maxDurationMs\":3300000,\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"now\":1790000000123,\"at\":1790000000123}"
macInput: "BJ1\nq3JtZ2FfZ3c0bE1uUXpXRA\ne\n0\n0\n{\"op\":\"welcome\",\"v\":1,\"protocol\":1,\"role\":\"executor\",\"nonce\":\"Ym9iX2V4ZWN1dG9yX25vbg\",\"names\":[\"resize-image\"],\"maxBatch\":25,\"maxDurationMs\":3300000,\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"now\":1790000000123,\"at\":1790000000123}"
mac:      ROP-nJGam2uGNx_2B4zMFJ-0xqY5zLtWtm2Yo-aOhFc   (hex 44e3fe9c919a9b6b86371ff6078ccc149fb4c6a639ccbb56b66d98a3e68e8457)
frame:    "BJ1 0 0 ROP-nJGam2uGNx_2B4zMFJ-0xqY5zLtWtm2Yo-aOhFc {\"op\":\"welcome\",\"v\":1,\"protocol\":1,\"role\":\"executor\",\"nonce\":\"Ym9iX2V4ZWN1dG9yX25vbg\",\"names\":[\"resize-image\"],\"maxBatch\":25,\"maxDurationMs\":3300000,\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"now\":1790000000123,\"at\":1790000000123}"
```

**invoke, gateway to executor: the session's first sequenced frame**

```text
sid:      "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:      g
seq, ack: 1, 0
json:     "{\"op\":\"invoke\",\"v\":1,\"id\":\"inv_01JB7Q2M9S0P\",\"kind\":\"job\",\"now\":1790000000456,\"deadlineAt\":1790000025456,\"namespace\":\"shop\",\"queue\":\"media\",\"jobs\":[{\"id\":\"01JB7Q2M8ZRT9V\",\"name\":\"resize-image\",\"data\":{\"url\":\"https://example.com/a.png\"},\"attempt\":1,\"maxAttempts\":3,\"timeoutMs\":20000,\"idempotencyKey\":\"shop:media:01JB7Q2M8ZRT9V:1790000000000:0:1\",\"fence\":\"h7f3-4211-1789:1790000000400\",\"delivery\":1}],\"at\":1790000000456}"
macInput: "BJ1\nq3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg\ng\n1\n0\n{\"op\":\"invoke\",\"v\":1,\"id\":\"inv_01JB7Q2M9S0P\",\"kind\":\"job\",\"now\":1790000000456,\"deadlineAt\":1790000025456,\"namespace\":\"shop\",\"queue\":\"media\",\"jobs\":[{\"id\":\"01JB7Q2M8ZRT9V\",\"name\":\"resize-image\",\"data\":{\"url\":\"https://example.com/a.png\"},\"attempt\":1,\"maxAttempts\":3,\"timeoutMs\":20000,\"idempotencyKey\":\"shop:media:01JB7Q2M8ZRT9V:1790000000000:0:1\",\"fence\":\"h7f3-4211-1789:1790000000400\",\"delivery\":1}],\"at\":1790000000456}"
mac:      W17zgbVzFQ-ihVTAHoysRCQPl0wmI38UFYj1iXCKfX0   (hex 5b5ef381b573150fa28554c01e8cac44240f974c26237f141588f589708a7d7d)
frame:    "BJ1 1 0 W17zgbVzFQ-ihVTAHoysRCQPl0wmI38UFYj1iXCKfX0 {\"op\":\"invoke\",\"v\":1,\"id\":\"inv_01JB7Q2M9S0P\",\"kind\":\"job\",\"now\":1790000000456,\"deadlineAt\":1790000025456,\"namespace\":\"shop\",\"queue\":\"media\",\"jobs\":[{\"id\":\"01JB7Q2M8ZRT9V\",\"name\":\"resize-image\",\"data\":{\"url\":\"https://example.com/a.png\"},\"attempt\":1,\"maxAttempts\":3,\"timeoutMs\":20000,\"idempotencyKey\":\"shop:media:01JB7Q2M8ZRT9V:1790000000000:0:1\",\"fence\":\"h7f3-4211-1789:1790000000400\",\"delivery\":1}],\"at\":1790000000456}"
```

**accepted, executor to gateway: seq 1, acknowledging the invoke**

```text
sid:      "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:      e
seq, ack: 1, 1
json:     "{\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
macInput: "BJ1\nq3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg\ne\n1\n1\n{\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
mac:      vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s   (hex bd28a8a893c8723fa8a325ce01f04abdca75721ae3847e32f218eace1d93ff7b)
frame:    "BJ1 1 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
```

**a bare ack, gateway to executor: seq 0, MAC'd in the session**

```text
sid:      "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:      g
seq, ack: 0, 1
json:     "{\"op\":\"ack\"}"
macInput: "BJ1\nq3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg\ng\n0\n1\n{\"op\":\"ack\"}"
mac:      vIqsqk0hGW3kWzYApQXmTJE7SwMJONTldvo122OwwAw   (hex bc8aacaa4d21196de45b3600a505e64c913b4b030938d4e576fa35db63b0c00c)
frame:    "BJ1 0 1 vIqsqk0hGW3kWzYApQXmTJE7SwMJONTldvo122OwwAw {\"op\":\"ack\"}"
```

**a log line outside ASCII: the JSON is MAC'd as UTF-8**

```text
sid:      "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:      e
seq, ack: 2, 1
json:     "{\"op\":\"log\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"level\":\"info\",\"message\":\"café ☕ — 100 %\",\"at\":1790000001201}"
macInput: "BJ1\nq3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg\ne\n2\n1\n{\"op\":\"log\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"level\":\"info\",\"message\":\"café ☕ — 100 %\",\"at\":1790000001201}"
mac:      HgJ5qLiw-brvtYV9VjpwSQcuvUgKjjMbfdcfN3Tk6xo   (hex 1e0279a8b8b0f9baefb5857d563a7049072ebd480a8e331b7dd71f3774e4eb1a)
frame:    "BJ1 2 1 HgJ5qLiw-brvtYV9VjpwSQcuvUgKjjMbfdcfN3Tk6xo {\"op\":\"log\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"level\":\"info\",\"message\":\"café ☕ — 100 %\",\"at\":1790000001201}"
```

**the largest seq and ack: 2^53 - 1, in decimal**

```text
sid:      "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:      e
seq, ack: 9007199254740991, 9007199254740991
json:     "{\"op\":\"heartbeat\",\"running\":[],\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"at\":1790000010470}"
macInput: "BJ1\nq3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg\ne\n9007199254740991\n9007199254740991\n{\"op\":\"heartbeat\",\"running\":[],\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"at\":1790000010470}"
mac:      dD3lAJ-_kGsFxUsYvRidF-UdBTaMCChdYUKVfFIbKeo   (hex 743de5009fbf906b05c54b18bd189d17e51d05368c08285d6142957c521b29ea)
frame:    "BJ1 9007199254740991 9007199254740991 dD3lAJ-_kGsFxUsYvRidF-UdBTaMCChdYUKVfFIbKeo {\"op\":\"heartbeat\",\"running\":[],\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"at\":1790000010470}"
```

**http-stream: sid is the invoke envelope's id, dir e, seq from 1**

```text
sid:      "inv_01JB7Q2M9S0P"
dir:      e
seq, ack: 1, 0
json:     "{\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
macInput: "BJ1\ninv_01JB7Q2M9S0P\ne\n1\n0\n{\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
mac:      7IIt2RSyAjnqqX267-v727800K0Nt3MDusV744LuDvI   (hex ec822dd914b20239eaa97dbaefebfbdbbf34d0ad0db77303bac57be382ee0ef2)
frame:    "BJ1 1 0 7IIt2RSyAjnqqX267-v727800K0Nt3MDusV744LuDvI {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
```

Frames a receiver refuses, checked with the `sid` and `dir` given:

**reflected: the executor's accepted, checked as if the gateway had sent it**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    g
frame:  "BJ1 1 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: mac
```

**another session: the same frame, checked under the http-stream sid**

```text
sid:    "inv_01JB7Q2M9S0P"
dir:    e
frame:  "BJ1 1 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: mac
```

**seq changed from 1 to 2, MAC kept**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    e
frame:  "BJ1 2 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: mac
```

**ack changed from 1 to 0, MAC kept**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    e
frame:  "BJ1 1 0 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: mac
```

**one byte of the JSON changed**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    e
frame:  "BJ1 1 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000471}"
reason: mac
```

**a leading zero in seq**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    e
frame:  "BJ1 01 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: malformed
```

**the MAC padded with =**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    e
frame:  "BJ1 1 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s= {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: malformed
```

**another protocol version's magic**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    e
frame:  "BJ2 1 1 vSioqJPIcj-ooyXOAfBKvcp1chrjhH4y8hjqzh2T_3s {\"op\":\"accepted\",\"job\":\"01JB7Q2M8ZRT9V\",\"attempt\":1,\"fence\":\"h7f3-4211-1789:1790000000400\",\"duplicate\":false,\"at\":1790000000470}"
reason: malformed
```

**a hello checked as a session frame: its sid is -, not the session's**

```text
sid:    "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg"
dir:    g
frame:  "BJ1 0 0 C258hBbMUyQO6L0eAXefTt9IyYIMsysGGIaNRDeAyic {\"op\":\"hello\",\"v\":1,\"protocols\":[1],\"role\":\"gateway\",\"nonce\":\"q3JtZ2FfZ3c0bE1uUXpXRA\",\"t\":1790000000,\"at\":1790000000000}"
reason: mac
```

### V.4 The binary frame

Secret `bun-jobs-test-secret`; the session's nonces are the text frame's, so `sid` is `q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg`. Bytes are hex. `authenticated` is what the tag covers: for a MAC'd frame, `"BJ1b" LF sid LF dir LF` then the header and the payload; for a sealed one, the AAD, which is the same prefix and the header alone. A frame on the TCP binding is sent behind its 4-byte length ([Appendix D](#appendix-d-the-tcp-binding)), which is not shown.

Frames a receiver accepts:

**hello, from a dialling gateway: sid "-", pn 0, HANDSHAKE, asking to seal**

```text
sid, dir:       "-", g
pn, seq, ack:   0, 0, 0
json:           "{\"op\":\"hello\",\"v\":1,\"protocols\":[1],\"role\":\"gateway\",\"nonce\":\"q3JtZ2FfZ3c0bE1uUXpXRA\",\"t\":1790000000,\"seal\":true,\"at\":1790000000000}"
header:         42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 2d 0a 67 0a 42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22
                68 65 6c 6c 6f 22 2c 22 76 22 3a 31 2c 22 70 72 6f 74 6f 63 6f 6c 73 22 3a 5b 31 5d 2c 22 72 6f
                6c 65 22 3a 22 67 61 74 65 77 61 79 22 2c 22 6e 6f 6e 63 65 22 3a 22 71 33 4a 74 5a 32 46 66 5a
                33 63 30 62 45 31 75 55 58 70 58 52 41 22 2c 22 74 22 3a 31 37 39 30 30 30 30 30 30 30 2c 22 73
                65 61 6c 22 3a 74 72 75 65 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 30 30 30 7d
tag:            6b 13 e6 68 43 7b 89 99 a6 86 f8 e6 8b 37 f1 55 ae 09 03 51 10 11 40 f3 f4 ce 59 e2 8a a5 eb ba
frame:          42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 68 65 6c 6c 6f 22 2c 22 76
                22 3a 31 2c 22 70 72 6f 74 6f 63 6f 6c 73 22 3a 5b 31 5d 2c 22 72 6f 6c 65 22 3a 22 67 61 74 65
                77 61 79 22 2c 22 6e 6f 6e 63 65 22 3a 22 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58
                70 58 52 41 22 2c 22 74 22 3a 31 37 39 30 30 30 30 30 30 30 2c 22 73 65 61 6c 22 3a 74 72 75 65
                2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 30 30 30 7d 6b 13 e6 68 43 7b 89 99 a6 86 f8 e6
                8b 37 f1 55 ae 09 03 51 10 11 40 f3 f4 ce 59 e2 8a a5 eb ba
```

**welcome, from the executor: sid is the hello's nonce, pn 0, HANDSHAKE**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA", e
pn, seq, ack:   0, 0, 0
json:           "{\"op\":\"welcome\",\"v\":1,\"protocol\":1,\"role\":\"executor\",\"nonce\":\"Ym9iX2V4ZWN1dG9yX25vbg\",\"names\":[\"resize-image\"],\"maxBatch\":25,\"maxDurationMs\":3300000,\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"seal\":true,\"now\":1790000000123,\"at\":1790000000123}"
header:         42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 0a 65 0a 42 4a
                01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 77 65 6c 63 6f 6d 65 22 2c 22 76
                22 3a 31 2c 22 70 72 6f 74 6f 63 6f 6c 22 3a 31 2c 22 72 6f 6c 65 22 3a 22 65 78 65 63 75 74 6f
                72 22 2c 22 6e 6f 6e 63 65 22 3a 22 59 6d 39 69 58 32 56 34 5a 57 4e 31 64 47 39 79 58 32 35 76
                62 67 22 2c 22 6e 61 6d 65 73 22 3a 5b 22 72 65 73 69 7a 65 2d 69 6d 61 67 65 22 5d 2c 22 6d 61
                78 42 61 74 63 68 22 3a 32 35 2c 22 6d 61 78 44 75 72 61 74 69 6f 6e 4d 73 22 3a 33 33 30 30 30
                30 30 2c 22 63 61 70 61 63 69 74 79 22 3a 7b 22 69 6e 46 6c 69 67 68 74 22 3a 30 2c 22 6d 61 78
                22 3a 38 2c 22 61 63 63 65 70 74 69 6e 67 22 3a 74 72 75 65 7d 2c 22 73 65 61 6c 22 3a 74 72 75
                65 2c 22 6e 6f 77 22 3a 31 37 39 30 30 30 30 30 30 30 31 32 33 2c 22 61 74 22 3a 31 37 39 30 30
                30 30 30 30 30 31 32 33 7d
tag:            63 3d 97 f1 4e f8 cd 5f cb 00 07 ba c5 52 81 3c 9f 1f 82 8d 08 7c 2a d2 42 4e 32 fe c6 2a 9f eb
frame:          42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 77 65 6c 63 6f 6d 65 22 2c
                22 76 22 3a 31 2c 22 70 72 6f 74 6f 63 6f 6c 22 3a 31 2c 22 72 6f 6c 65 22 3a 22 65 78 65 63 75
                74 6f 72 22 2c 22 6e 6f 6e 63 65 22 3a 22 59 6d 39 69 58 32 56 34 5a 57 4e 31 64 47 39 79 58 32
                35 76 62 67 22 2c 22 6e 61 6d 65 73 22 3a 5b 22 72 65 73 69 7a 65 2d 69 6d 61 67 65 22 5d 2c 22
                6d 61 78 42 61 74 63 68 22 3a 32 35 2c 22 6d 61 78 44 75 72 61 74 69 6f 6e 4d 73 22 3a 33 33 30
                30 30 30 30 2c 22 63 61 70 61 63 69 74 79 22 3a 7b 22 69 6e 46 6c 69 67 68 74 22 3a 30 2c 22 6d
                61 78 22 3a 38 2c 22 61 63 63 65 70 74 69 6e 67 22 3a 74 72 75 65 7d 2c 22 73 65 61 6c 22 3a 74
                72 75 65 2c 22 6e 6f 77 22 3a 31 37 39 30 30 30 30 30 30 30 31 32 33 2c 22 61 74 22 3a 31 37 39
                30 30 30 30 30 30 30 31 32 33 7d 63 3d 97 f1 4e f8 cd 5f cb 00 07 ba c5 52 81 3c 9f 1f 82 8d 08
                7c 2a d2 42 4e 32 fe c6 2a 9f eb
```

**a refusal, from the executor in the welcome's place: close at seq 0, HANDSHAKE, MAC'd with the hello's nonce**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA", e
pn, seq, ack:   0, 0, 0
json:           "{\"op\":\"close\",\"code\":\"SIGNATURE_TIMESTAMP\",\"at\":1790000000123}"
header:         42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 0a 65 0a 42 4a
                01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 63 6c 6f 73 65 22 2c 22 63 6f 64
                65 22 3a 22 53 49 47 4e 41 54 55 52 45 5f 54 49 4d 45 53 54 41 4d 50 22 2c 22 61 74 22 3a 31 37
                39 30 30 30 30 30 30 30 31 32 33 7d
tag:            26 ef 83 18 42 6a 26 bd 02 5b 0e 7c 70 6b 7f 3f c1 6b d2 f5 a2 1d fa 74 64 78 5d 9e e7 4f b9 b8
frame:          42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 63 6c 6f 73 65 22 2c 22 63
                6f 64 65 22 3a 22 53 49 47 4e 41 54 55 52 45 5f 54 49 4d 45 53 54 41 4d 50 22 2c 22 61 74 22 3a
                31 37 39 30 30 30 30 30 30 30 31 32 33 7d 26 ef 83 18 42 6a 26 bd 02 5b 0e 7c 70 6b 7f 3f c1 6b
                d2 f5 a2 1d fa 74 64 78 5d 9e e7 4f b9 b8
```

**ping, gateway to executor, MAC'd (a TLS or Unix session): pn 1, seq 1, SEQUENCED**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
pn, seq, ack:   1, 1, 0
json:           "{\"op\":\"ping\",\"id\":\"p-1\",\"at\":1790000000200}"
header:         42 4a 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 2e 59 6d 39 69
                58 32 56 34 5a 57 4e 31 64 47 39 79 58 32 35 76 62 67 0a 67 0a 42 4a 01 01 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64 22 3a 22 70 2d 31 22 2c 22 61 74
                22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d
tag:            79 49 e2 c7 73 8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
frame:          42 4a 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
                22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
                8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
```

**the largest pn, seq and ack: 2^53 - 1**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", e
pn, seq, ack:   9007199254740991, 9007199254740991, 9007199254740991
json:           "{\"op\":\"heartbeat\",\"running\":[],\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"at\":1790000010470}"
header:         42 4a 01 01 00 00 00 00 00 00 00 00 00 1f ff ff ff ff ff ff 00 1f ff ff ff ff ff ff 00 1f ff ff
                ff ff ff ff 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 2e 59 6d 39 69
                58 32 56 34 5a 57 4e 31 64 47 39 79 58 32 35 76 62 67 0a 65 0a 42 4a 01 01 00 00 00 00 00 00 00
                00 00 1f ff ff ff ff ff ff 00 1f ff ff ff ff ff ff 00 1f ff ff ff ff ff ff 00 00 00 00 00 00 00
                00 00 00 00 01 7b 22 6f 70 22 3a 22 68 65 61 72 74 62 65 61 74 22 2c 22 72 75 6e 6e 69 6e 67 22
                3a 5b 5d 2c 22 63 61 70 61 63 69 74 79 22 3a 7b 22 69 6e 46 6c 69 67 68 74 22 3a 30 2c 22 6d 61
                78 22 3a 38 2c 22 61 63 63 65 70 74 69 6e 67 22 3a 74 72 75 65 7d 2c 22 61 74 22 3a 31 37 39 30
                30 30 30 30 31 30 34 37 30 7d
tag:            70 01 e3 8f 4c 3c d7 b9 cf e3 04 2f 8a 68 ee 31 cf 06 9e 80 ff 48 48 60 6b 26 9e a7 c6 e9 40 4e
frame:          42 4a 01 01 00 00 00 00 00 00 00 00 00 1f ff ff ff ff ff ff 00 1f ff ff ff ff ff ff 00 1f ff ff
                ff ff ff ff 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 68 65 61 72 74 62 65 61 74
                22 2c 22 72 75 6e 6e 69 6e 67 22 3a 5b 5d 2c 22 63 61 70 61 63 69 74 79 22 3a 7b 22 69 6e 46 6c
                69 67 68 74 22 3a 30 2c 22 6d 61 78 22 3a 38 2c 22 61 63 63 65 70 74 69 6e 67 22 3a 74 72 75 65
                7d 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 31 30 34 37 30 7d 70 01 e3 8f 4c 3c d7 b9 cf e3 04
                2f 8a 68 ee 31 cf 06 9e 80 ff 48 48 60 6b 26 9e a7 c6 e9 40 4e
```

### V.5 Sealing

The direction keys, from HKDF-SHA256 with the secret's UTF-8 bytes as the input key, the two nonces' decoded bytes (the dialler's, then the dialled side's) as the salt, and 32 bytes of output:

```text
salt:   ab 72 6d 67 61 5f 67 77 34 6c 4d 6e 51 7a 57 44 62 6f 62 5f 65 78 65 63 75 74 6f 72 5f 6e 6f 6e
info g: "bun-jobs/1 aead g"
key g:  e0 8c d7 2f fa ef be de dc 8e 52 74 68 c3 7c ed 14 ba 98 fa e6 9b 5f 9b 0b 6f 3f 71 67 15 be 80
info e: "bun-jobs/1 aead e"
key e:  ce 26 a0 cb c6 64 e7 f0 1a de 0a 61 ec 12 0b cd a2 4d e7 06 17 2c 7e 82 7a 5e 1f 76 b9 5e 47 96
```

Sealed frames a receiver accepts (AES-256-GCM under the sender's direction key; the 16-byte tag ends the frame):

**the same ping, sealed (plain TCP): the payload is ciphertext, the tag 16 bytes**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
pn, seq, ack:   1, 1, 0
json:           "{\"op\":\"ping\",\"id\":\"p-1\",\"at\":1790000000200}"
header:         42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 2e 59 6d 39 69
                58 32 56 34 5a 57 4e 31 64 47 39 79 58 32 35 76 62 67 0a 67 0a 42 4a 01 03 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 00 01
nonce:          00 00 00 67 00 00 00 00 00 00 00 01
tag:            7f e6 d0 0e 91 86 7a 1d af 4f 10 a4 85 72 75 19
frame:          42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
                00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 76 68 81 1f 5f 2e 8f 2f 70 66 f0 d9 92 76 5c bb
                2d 14 51 0b 7e b9 51 cd 3d 0e cf 9a af ad c3 fe a8 66 0a 60 a7 e0 05 53 0f fb 69 7f e6 d0 0e 91
                86 7a 1d af 4f 10 a4 85 72 75 19
```

**pong, executor to gateway, sealed: pn 1, seq 1, acknowledging the ping**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", e
pn, seq, ack:   1, 1, 1
json:           "{\"op\":\"pong\",\"id\":\"p-1\",\"capacity\":{\"inFlight\":0,\"max\":8,\"accepting\":true},\"at\":1790000000210}"
header:         42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
                00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 2e 59 6d 39 69
                58 32 56 34 5a 57 4e 31 64 47 39 79 58 32 35 76 62 67 0a 65 0a 42 4a 01 03 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00
                00 00 00 00 01
nonce:          00 00 00 65 00 00 00 00 00 00 00 01
tag:            a2 0b bf c1 41 c4 65 8a 3c fe 2c 67 a6 17 47 73
frame:          42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
                00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 01 96 d8 ab e9 90 fa ba 94 37 ea 8e c2 2f c0 a9 55
                9c 99 ec ea 31 0e 39 bd 4e 8d 61 f5 2e 66 86 d8 2c d9 a6 41 1f 02 1f b4 39 3c fa 57 88 c8 39 56
                5b 13 f0 8f 21 2d 24 ec 6d 05 ee 83 a3 d5 59 34 05 24 de 33 53 17 6b d3 d5 d0 b6 80 73 b5 51 10
                81 b8 ce 66 aa e4 10 2e e1 11 ed 73 2c 66 a2 0b bf c1 41 c4 65 8a 3c fe 2c 67 a6 17 47 73
```

**a bare ack, gateway to executor, sealed: seq 0, not SEQUENCED**

```text
sid, dir:       "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
pn, seq, ack:   2, 0, 1
json:           "{\"op\":\"ack\"}"
header:         42 4a 01 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 02 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 01
authenticated:  42 4a 31 62 0a 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58 70 58 52 41 2e 59 6d 39 69
                58 32 56 34 5a 57 4e 31 64 47 39 79 58 32 35 76 62 67 0a 67 0a 42 4a 01 02 00 00 00 00 00 00 00
                00 00 00 00 00 00 00 00 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00
                00 00 00 00 01
nonce:          00 00 00 67 00 00 00 00 00 00 00 02
tag:            63 76 62 26 df 9a 79 c3 c4 61 8b 0b fb e7 b7 74
frame:          42 4a 01 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 02 00 00 00 00 00 00 00 00 00 00 00 00
                00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 01 73 41 54 d6 4e 46 36 e8 87 f3 ae e8 63 76 62 26
                df 9a 79 c3 c4 61 8b 0b fb e7 b7 74
```

Frames a receiver refuses, checked with the `sid` and `dir` given, on a session sealed or not as `sealed` says:

**reflected: the gateway's ping, checked as if the executor had sent it**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", e
sealed:   false
frame:    42 4a 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   mac
```

**pn changed from 1 to 2, tag kept**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 02 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   mac
```

**one byte of the payload changed**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6e 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   mac
```

**sealed: one byte of the ciphertext changed**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   true
frame:    42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 77 68 81 1f 5f 2e 8f 2f 70 66 f0 d9 92 76 5c bb
          2d 14 51 0b 7e b9 51 cd 3d 0e cf 9a af ad c3 fe a8 66 0a 60 a7 e0 05 53 0f fb 69 7f e6 d0 0e 91
          86 7a 1d af 4f 10 a4 85 72 75 19
reason:   mac
```

**sealed: reflected, opened under the executor's key**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", e
sealed:   true
frame:    42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 76 68 81 1f 5f 2e 8f 2f 70 66 f0 d9 92 76 5c bb
          2d 14 51 0b 7e b9 51 cd 3d 0e cf 9a af ad c3 fe a8 66 0a 60 a7 e0 05 53 0f fb 69 7f e6 d0 0e 91
          86 7a 1d af 4f 10 a4 85 72 75 19
reason:   mac
```

**sealed: the header's ack changed, tag kept (the header is authenticated)**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   true
frame:    42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 01 76 68 81 1f 5f 2e 8f 2f 70 66 f0 d9 92 76 5c bb
          2d 14 51 0b 7e b9 51 cd 3d 0e cf 9a af ad c3 fe a8 66 0a 60 a7 e0 05 53 0f fb 69 7f e6 d0 0e 91
          86 7a 1d af 4f 10 a4 85 72 75 19
reason:   mac
```

**a frame that is not sealed, on a sealed session**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   true
frame:    42 4a 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   context
```

**a sealed frame, on a session that is not sealed**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 76 68 81 1f 5f 2e 8f 2f 70 66 f0 d9 92 76 5c bb
          2d 14 51 0b 7e b9 51 cd 3d 0e cf 9a af ad c3 fe a8 66 0a 60 a7 e0 05 53 0f fb 69 7f e6 d0 0e 91
          86 7a 1d af 4f 10 a4 85 72 75 19
reason:   context
```

**a flag version 1 does not define (bit 4)**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 11 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   malformed
```

**version 2**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 02 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   malformed
```

**seq 1 without SEQUENCED**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   malformed
```

**a pn above 2^53 - 1**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 01 00 00 00 00 00 00 00 00 00 20 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 70 69 6e 67 22 2c 22 69 64
          22 3a 22 70 2d 31 22 2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 32 30 30 7d 79 49 e2 c7 73
          8a f4 fb 9a 68 e2 eb 1f 50 1a 34 27 af 96 03 50 4e 7a 00 e0 2b 60 ec 4d 67 d8 be
reason:   malformed
```

**a hello checked as a session frame: its sid is -, not the session's**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", g
sealed:   false
frame:    42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 68 65 6c 6c 6f 22 2c 22 76
          22 3a 31 2c 22 70 72 6f 74 6f 63 6f 6c 73 22 3a 5b 31 5d 2c 22 72 6f 6c 65 22 3a 22 67 61 74 65
          77 61 79 22 2c 22 6e 6f 6e 63 65 22 3a 22 71 33 4a 74 5a 32 46 66 5a 33 63 30 62 45 31 75 55 58
          70 58 52 41 22 2c 22 74 22 3a 31 37 39 30 30 30 30 30 30 30 2c 22 73 65 61 6c 22 3a 74 72 75 65
          2c 22 61 74 22 3a 31 37 39 30 30 30 30 30 30 30 30 30 30 7d 6b 13 e6 68 43 7b 89 99 a6 86 f8 e6
          8b 37 f1 55 ae 09 03 51 10 11 40 f3 f4 ce 59 e2 8a a5 eb ba
reason:   mac
```

**a close at seq 0 without HANDSHAKE**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA", e
sealed:   false
frame:    42 4a 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 63 6c 6f 73 65 22 2c 22 63
          6f 64 65 22 3a 22 53 49 47 4e 41 54 55 52 45 5f 54 49 4d 45 53 54 41 4d 50 22 2c 22 61 74 22 3a
          31 37 39 30 30 30 30 30 30 30 31 32 33 7d 05 44 80 d6 0e 8d b2 34 a0 3f 73 48 9b fc 03 3b c5 e7
          24 3c 46 90 e8 51 85 34 5c ae 2f 4e e3 31
reason:   context
```

**a refusal MAC'd with the session's sid, not a hello's nonce**

```text
sid, dir: "q3JtZ2FfZ3c0bE1uUXpXRA.Ym9iX2V4ZWN1dG9yX25vbg", e
sealed:   false
frame:    42 4a 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
          00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 7b 22 6f 70 22 3a 22 63 6c 6f 73 65 22 2c 22 63
          6f 64 65 22 3a 22 53 49 47 4e 41 54 55 52 45 5f 54 49 4d 45 53 54 41 4d 50 22 2c 22 61 74 22 3a
          31 37 39 30 30 30 30 30 30 30 31 32 33 7d 10 94 be be 78 6a 40 8a 5f bb df 36 26 ac 76 f3 c4 b4
          d7 83 db 98 3d d3 43 33 d1 9d 2c 60 09 69
reason:   context
```

<!-- END generated: vectors -->
