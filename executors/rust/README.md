# The Rust reference executor

A remote executor for @bunnery/jobs in Rust, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames, over loopback TCP or a Unix socket). It uses the standard library
alone: no crate, so `cargo build --offline` works on a fresh machine.

- [`src/main.rs`](src/main.rs) is the executor: configuration and handlers,
  signing, the store, attempts, streams, validation and HTTP/1.1 on a
  `TcpListener`, a thread per connection.
- [`src/crypto.rs`](src/crypto.rs) holds SHA-256, HMAC-SHA256, hex and
  base64url, tested against FIPS 180-4's and RFC 4231's vectors.
- [`src/json.rs`](src/json.rs) reads and writes JSON. Objects keep their
  members' order and numbers keep their text, so a job's data goes back
  exactly as it came.
- [`src/tcp.rs`](src/tcp.rs) is the `tcp` binding: the binary frame, one
  session per connection, and its server.

It is checked on Rust 1.95 on Linux only.

## Run it

```bash
cargo build --release --offline
EXECUTOR_SECRET=change-me-to-a-long-random-secret target/release/bunjobs-executor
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

## Run it over TCP

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp target/release/bunjobs-executor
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
port. The standard library has neither TLS nor AES-GCM, so this executor
neither serves `tcp+tls://` (it refuses `EXECUTOR_TLS_CERT` at start-up)
nor seals: it closes a session that asks to be sealed, and a plain session
from another host, which nothing would hide. Between machines, use
`http-stream` behind a TLS proxy, or an executor that seals.

## Put your own handlers in

`HANDLERS` maps a job name to a `Handler`, a function of the job and its
cancellation signal:

```rust
fn resize(job: &Job, signal: &Signal) -> Result<Option<Value>, JobError> {
    job.progress(Value::int(10));
    job.log(&format!("resizing {}", job.field("url").and_then(Value::as_str).unwrap_or("")));
    for part in parts_of(&job.data) {
        if signal.aborted() {
            return Err(JobError::new("cancelled"));
        }
        handle(part);
    }
    Ok(Some(Value::obj([("done", Value::Bool(true))])))
}

const HANDLERS: &[(&str, Handler)] = &[("resize", resize)];
```

- `job` has `id`, `name`, `data` (`None` when the message had none),
  `attempt`, `log(line)` and `progress(value)`. A log line and a progress
  value reach the worker at once on `http-stream`, and with the outcome on
  `http`.
- `signal` is set when the gateway cancels the attempt or its time runs
  out. `signal.wait(ms)` sleeps and returns `true` if it was set meanwhile.
  The outcome is answered at once either way, and the slot is freed when
  your handler returns, so check it in long loops.
- `Ok(Some(value))` is the job's result and `Ok(None)` completes it with
  none. `Err(JobError::new(…))` fails the attempt, and the queue retries
  it; `JobError::unrecoverable(…)` fails it for good. A panic fails the
  attempt too.

## How it maps onto the protocol

- **Signing** (`sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison takes
  the same time wherever the bytes differ.
- **The store** (`Global`): a map with expiry holding each job's newest
  fence, each attempt's outcome by its `idempotencyKey`, and the alias
  `status` reads, for 10 minutes. The decisions that must not interleave
  (slots, fences, records) take one lock.
- **Attempts** (`run_job`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run on a thread of its own, within
  the least of `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the
  gateway's deadline less the gateway's own `now`.
- **Streams** (`StreamLog`): each frame numbered and MAC'd, the last
  megabyte kept for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`, written as chunked transfer encoding.
- **Requests** (`post`): the protocol header, the size, the signature, JSON,
  the version, the schema, then the op. A refusal before the signature is
  checked is never signed.
- **Drain**: SIGTERM, caught with the C library's `signal(2)` (the one
  `unsafe` block), stops new work, waits for the attempts and answers in
  progress (at most `EXECUTOR_DRAIN_GRACE_MS`), then exits with status 0.
  Over `tcp`, each session first gets `close` with code `DRAINING` and
  `drain: true`, and is ended once its jobs are answered.
- **The tcp binding** (`src/tcp.rs`): `encode` and `open` are the binary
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
  logic on an async runtime.
- **No error stack.** A failed attempt's error carries its name and message
  only.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only rust
```

That runs its unit tests, builds it with warnings as errors, and runs every
conformance check against it, the `tcp` binding's included, with the
published signature, stream-frame and binary-frame vectors through
`target/release/bunjobs-executor --self-test`.
