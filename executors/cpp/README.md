# The C++ reference executor

A remote executor for @bunnery/jobs in C++20, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames, over loopback TCP or a Unix socket). It uses the standard library
and POSIX sockets alone: no OpenSSL, no HTTP or JSON library, one `make`.

- [`src/main.cpp`](src/main.cpp) is the executor: configuration and
  handlers, signing, the store, attempts, streams, validation and HTTP/1.1
  on a listening socket, a thread per connection.
- [`src/crypto.hpp`](src/crypto.hpp) holds SHA-256, HMAC-SHA256, hex and
  base64url.
- [`src/json.hpp`](src/json.hpp) reads and writes JSON. Objects keep their
  members' order and numbers keep their text, so a job's data goes back
  exactly as it came.
- [`src/tcp.hpp`](src/tcp.hpp) is the `tcp` binding: the binary frame, one
  session per connection, and its server.

It is checked with GCC 15 on Linux only. It builds with
`-Wall -Wextra -Wpedantic -Wshadow -Wconversion -Werror`.

## Run it

```bash
make
EXECUTOR_SECRET=change-me-to-a-long-random-secret build/bunjobs-executor
```

It prints one line when it listens:

```json
{"listening":"http://127.0.0.1:41234/bun-jobs","pid":1234}
```

Point a worker at that URL with the same secret:

```ts
jobs.remoteWorker("media", {
  url: "http://127.0.0.1:41234/bun-jobs",
  secret: process.env.EXECUTOR_SECRET!,
  binding: "http-stream", // or "http"
});
```

The `EXECUTOR_*` variables in
[the folder's README](../README.md#the-contract-every-reference-keeps)
change where it listens and its limits. A comma list in `EXECUTOR_SECRET`
is a rotation list: the first key signs, and any of them verifies.

`make SANITIZE=1` builds it with AddressSanitizer and
UndefinedBehaviorSanitizer. Run that build with
`ASAN_OPTIONS=detect_leaks=0`: the process ends with `_Exit` after a drain,
with its connection threads still detached, which the leak check would
report.

## Run it over TCP

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp build/bunjobs-executor
```

It prints where it listens, `{"listening":"tcp://127.0.0.1:41235","pid":1234}`,
and a worker on the same machine connects with that URL alone (no
`binding`):

```ts
jobs.remoteWorker("media", {
  url: "tcp://127.0.0.1:41235",
  secret: process.env.EXECUTOR_SECRET!,
});
```

`EXECUTOR_UNIX=/run/media.sock` serves `unix:///run/media.sock` instead of a
port. With no OpenSSL there is neither TLS nor AES-GCM, so this executor
neither serves `tcp+tls://` (it refuses `EXECUTOR_TLS_CERT` at start-up)
nor seals: it closes a session that asks to be sealed, and a plain session
from another host, which nothing would hide. Between machines, use
`http-stream` behind a TLS proxy, or an executor that seals.

## Put your own handlers in

`handlers()` maps a job name to a `Handler`, a function of the job and its
cancellation signal:

```cpp
static std::optional<Value> resize(const Job& job, Signal& signal) {
  job.progress(Value::integer(10));
  const Value* url = job.field("url");
  job.log("resizing " + (url ? url->text : string()));
  for (const auto& part : parts_of(job.data)) {
    if (signal.aborted()) throw JobError{"Error", "cancelled"};
    handle(part);
  }
  return Value::obj({{"done", Value::boolean(true)}});
}
```

- `job` has `id`, `name`, `data` (empty when the message had none),
  `attempt`, `log(line)` and `progress(value)`. A log line and a progress
  value reach the worker at once on `http-stream`, and with the outcome on
  `http`.
- `signal` is set when the gateway cancels the attempt or its time runs
  out. `signal.wait(ms)` sleeps and returns true if it was set meanwhile.
  The outcome is answered at once either way, and the slot is freed when
  your handler returns, so check it in long loops.
- What you return is the job's result, and `std::nullopt` completes it with
  none. Throwing `JobError` (or any `std::exception`) fails the attempt, and
  the queue retries it; `JobError::unrecoverable(…)` fails it for good.

## How it maps onto the protocol

- **Signing** (`sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison takes
  the same time wherever the bytes differ.
- **The store** (`store`): a map with expiry holding each job's newest
  fence, each attempt's outcome by its `idempotencyKey`, and the alias
  `status` reads, for 10 minutes. The decisions that must not interleave
  (slots, fences, records) take one lock, `global_mutex`.
- **Attempts** (`run_job`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run on a thread of its own, within
  the least of `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the
  gateway's deadline less the gateway's own `now`.
- **Streams** (`StreamLog`): each frame numbered and MAC'd, the last
  megabyte kept for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`, written as chunked transfer encoding.
- **Requests** (`post`): the protocol header, the size, the signature,
  UTF-8 and JSON, the version, the schema, then the op. A refusal before the
  signature is checked is never signed.
- **Drain**: SIGTERM stops new work, waits for the attempts and answers in
  progress (at most `EXECUTOR_DRAIN_GRACE_MS`), then exits with status 0.
  Writes use `MSG_NOSIGNAL` and SIGPIPE is ignored, so a client that goes
  away ends only its own connection. Over `tcp`, each session first gets
  `close` with code `DRAINING` and `drain: true`, and is ended once its jobs
  are answered.
- **The tcp binding** (`src/tcp.hpp`): `encode` and `open` are the binary
  frame, a 48-byte header, the payload and an HMAC-SHA256 tag
  (`session_keys`, HKDF over HMAC, derives a sealed session's keys for the
  self-test only). The frame also carries a `hello`'s refusal: a `close` at
  seq 0, with HANDSHAKE, MAC'd with a nonce alone; a `close` at seq 0
  without HANDSHAKE, or MAC'd with a session's id, is refused as `context`.
  A session is one connection on a thread of its own: the preface, a `hello`
  that must verify under a key (one that does not gets no answer: nothing is
  signed for it), sit within 300 s, carry an unseen nonce and offer version
  1 (one that does not is refused with a `close` naming the reason in the
  `welcome`'s place, MAC'd with the `hello`'s nonce under the key that
  verified it), a `welcome` MAC'd with the key that verified it, then packet
  numbers that only go up, a repeated frame dropped, a gap closed with
  `SEQUENCE_GAP`, a bare `ack` after the `hello`'s `ackDelayMs`, and
  heartbeats.

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `run_job`'s order of checks.
- **No WebSocket sessions, no resume and no runs.** Its sessions are the
  `tcp` binding's; a dropped one is not resumed (the worker asks `status` on
  its next session, answered from the store); an invoke of kind `run` gets
  `handler-not-found`.
- **No TLS and no sealing.** Serve HTTP behind a TLS-terminating proxy;
  `tcp` stays on one machine (loopback or a Unix socket).
- **A thread per connection and per attempt.** That is simple to read and
  fine for a reference; an application under heavy load would put the same
  logic on an event loop.
- **No error stack.** A failed attempt's error carries its name and message
  only.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only cpp
```

That builds it with warnings as errors and runs every conformance check
against it, the `tcp` binding's included, with the published signature,
stream-frame and binary-frame vectors through
`build/bunjobs-executor --self-test`.
