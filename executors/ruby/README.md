# The Ruby reference executor

A remote executor for @bunnery/jobs in Ruby, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames over TCP, TLS or a Unix socket, encrypted with AES-256-GCM when
nothing else protects it). It uses the standard library alone (`socket`,
`openssl`, `json`): no gem, no Bundler, no Rack server.

- [`executor.rb`](executor.rb): configuration and the handlers, the store
  of fences and remembered attempts, one attempt's run, the streams, the
  answers, the routes, the self-test and the server.
- [`lib/protocol.rb`](lib/protocol.rb): what does not depend on HTTP: the
  signature and the replay cache, the stream frame and its negotiation,
  strict JSON, and the messages' validation.
- [`lib/http.rb`](lib/http.rb): a small HTTP/1.1 server on `TCPServer`, a
  thread per connection. Ruby's standard library has had no HTTP server
  since WEBrick left it.
- [`lib/tcp.rb`](lib/tcp.rb): the `tcp` binding: the binary frame,
  sealing, one session per connection, and its server.

It needs Ruby 3.0 or later, and is checked with Ruby 3.3 only.

## Run it

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret ruby executor.rb
```

Without Ruby installed, run it in the official image (the folder mounted,
run as your own user, on the host's network):

```bash
docker run --rm --init --network host --user "$(id -u):$(id -g)" \
  -e EXECUTOR_SECRET -v "$PWD:/work" -w /work ruby:3.3 ruby executor.rb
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
is a rotation list: the first key signs, and any of them verifies. Each key
must be at least 32 bytes. SIGTERM drains it: it stops taking work, finishes
what runs (at most `EXECUTOR_DRAIN_GRACE_MS`) and exits 0.

## Run it over TCP

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp ruby executor.rb
```

It prints where it listens, `{"listening":"tcp://127.0.0.1:41235","pid":1234}`,
and a worker connects with that URL alone (no `binding`):

```ts
jobs.remoteWorker("media", {
  url: "tcp://127.0.0.1:41235",
  secret: process.env.EXECUTOR_SECRET!,
});
```

- **TLS:** set `EXECUTOR_TLS_CERT` to a PEM certificate chain and
  `EXECUTOR_TLS_KEY` to its PEM private key and it serves `tcp+tls://` (ALPN
  `bun-jobs/1`); the worker passes the certificate's issuer as `tls.ca`
  when it is not a public one.
- **A Unix socket:** `EXECUTOR_UNIX=/run/media.sock` serves
  `unix:///run/media.sock` instead of a port.
- **Plain TCP between hosts** is sealed: a session from anywhere but
  loopback has every frame after the handshake encrypted with AES-256-GCM,
  under keys derived from the secret and the two sides' nonces, whether or
  not the worker asked. On loopback it seals only when asked.

## Put your own handlers in

`HANDLERS` in `executor.rb` maps a job name to a callable taking the job
and its cancellation:

```ruby
HANDLERS = {
  "resize" => lambda do |job, cancel|
    job.progress(10)
    job.log("resizing #{job.field('url')}")
    parts_of(job.field("url")).each do |part|
      raise cancel.reason if cancel.aborted?

      handle(part)
    end
    { "done" => true }
  end,
}.freeze
```

- `job` has `id`, `name`, `data` (the parsed JSON, objects as `Hash` with
  string keys), `data?`, `attempt`, `field(key)`, `log(line)` and
  `progress(value)`. A log line and a progress value reach the worker at
  once on `http-stream`, and with the outcome on `http`.
- `cancel.aborted?` turns true when the gateway cancels the attempt or its
  time runs out, `cancel.reason` is why, and `cancel.sleep(seconds)` waits
  unless it does, then raises the reason. The outcome is answered at once
  either way, and the slot is freed when your callable returns, so stop when
  it aborts.
- What you return is the job's result, any value `JSON.generate` writes
  (`UNDEFINED` for none). An exception fails the attempt, and the queue
  retries it; `UnrecoverableJobError` fails it for good.

Each attempt runs in a thread of its own. Ruby's global lock lets one
thread run Ruby code at a time, and releases it while a thread waits on a
socket, a file or a sleep: an executor of I/O-bound jobs keeps up, and one
of CPU-bound jobs runs them one at a time, heartbeats included. For those,
run several copies.

## How it maps onto the protocol

- **Signing** (`Protocol.sign`, `Protocol.verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `OpenSSL.fixed_length_secure_compare`.
- **Strict JSON** (`Protocol.loads`): Ruby's `JSON.parse` takes `/* */` and
  `//` comments, which JSON has not, so a `/` outside a string refuses the
  body first, as JavaScript's parser would.
- **The store** (`STORE`): a hash with expiry holding each job's newest
  fence, each attempt's outcome by its `idempotencyKey`, and the alias
  `status` reads, for 10 minutes. The decisions that must not interleave
  (slots, fences, records) take one monitor, `LOCK`.
- **Attempts** (`run_job`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run, within the least of
  `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the gateway's
  deadline less the gateway's own `now`.
- **Streams** (`StreamLog`): each frame numbered and MAC'd, the last
  megabyte kept for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`, written as a chunk at once.
- **Requests** (`post`): the protocol header, the size, the signature,
  JSON, the version, the schema, then the op. A refusal before the
  signature is checked is never signed. A body over the limit is read and
  dropped before the `413`, so the worker reads the answer rather than a
  reset. Lengths are counted in UTF-16 units, as the protocol's reference
  counts them.
- **The tcp binding** (`lib/tcp.rb`): `Tcp.encode` and `Tcp.open` are the
  binary frame, a 48-byte header, the payload and an HMAC-SHA256 tag, or on
  a sealed session the payload encrypted with AES-256-GCM (OpenSSL) and its
  16-byte tag (`session_keys`: `OpenSSL::KDF.hkdf` over both nonces, one key
  per direction). The frame also carries a `hello`'s refusal: a `close` at
  seq 0, with HANDSHAKE, MAC'd with a nonce alone; a `close` at seq 0
  without HANDSHAKE, or MAC'd with a session's id, is refused as `context`.
  A `Session` is one connection: the preface, a `hello` that must verify
  under a key (one that does not gets no answer: nothing is signed for it),
  sit within 300 s, carry an unseen nonce and offer version 1 (one that does
  not is refused with a `close` naming the reason in the `welcome`'s place,
  MAC'd with the `hello`'s nonce under the key that verified it), a
  `welcome` MAC'd with the key that verified it, then packet numbers that
  only go up, a repeated frame dropped, a gap closed with `SEQUENCE_GAP`, a
  bare `ack` after the `hello`'s `ackDelayMs`, heartbeats, and on SIGTERM a
  `close DRAINING` with `drain: true` while the running jobs finish.

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `run_job`'s order of checks.
- **No WebSocket sessions, no resume and no runs.** Its sessions are the
  `tcp` binding's; a dropped one is not resumed (the worker asks `status` on
  its next session, answered from the store); an invoke of kind `run` gets
  `handler-not-found`.
- **No TLS over HTTP.** Serve the HTTP server behind a TLS-terminating
  proxy; over `tcp`, use its own TLS.
- **A lone surrogate escape** (`"\ud800"`) in a body is refused as not
  JSON, which Ruby's parser does and JavaScript's does not.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only ruby
```

That runs every conformance check against it, the `tcp` binding's
included, with the published signature, stream-frame and binary-frame
vectors (sealed ones too) through `ruby executor.rb --self-test`.
Without Ruby on `PATH` it runs in `ruby:3.3`.
