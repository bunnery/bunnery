# The PHP reference executor

A remote executor for @bunnery/jobs in PHP, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames over TCP, TLS or a Unix socket, encrypted with AES-256-GCM when
nothing else protects it). Over HTTP it uses PHP's core alone (streams,
`hash_hmac`, `json_encode`): no extension to enable, no Composer package, no
web server in front. The `tcp` binding's TLS and encryption also need the
`openssl` extension, which the official image has.

- [`src/executor.php`](src/executor.php): configuration and the handlers,
  the store of fences and remembered attempts, one attempt's run, the
  streams, the answers, the routes, the self-test and the server.
- [`src/protocol.php`](src/protocol.php): what does not depend on HTTP: the
  signature and the replay cache, the stream frame and its negotiation,
  JSON, and the messages' validation.
- [`src/loop.php`](src/loop.php): an event loop on `stream_select`, fibers
  for code that waits, and a small HTTP/1.1 server on them.
- [`src/tcp.php`](src/tcp.php): the `tcp` binding: the binary frame,
  sealing, one session per connection, and its server, on the same loop.
- [`run.sh`](run.sh): starts it, and turns SIGTERM into a drain (below).

It needs PHP 8.1 or later (fibers), and is checked with PHP 8.5 only.

## Run it

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret sh run.sh
```

Without PHP installed, run it in the official image (the folder mounted, run
as your own user, on the host's network):

```bash
docker run --rm --init --network host --user "$(id -u):$(id -g)" \
  -e EXECUTOR_SECRET -v "$PWD:/work" -w /work php:8.5-cli sh run.sh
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
must be at least 32 bytes.

**Stop it with SIGTERM to drain it**: it stops taking work, finishes what
runs (at most `EXECUTOR_DRAIN_GRACE_MS`) and exits 0. PHP catches a signal
only through its `pcntl` extension, which the official image leaves out, so
`run.sh` traps SIGTERM and writes `drain` on the executor's standard input.
With `pcntl` enabled, `php src/executor.php` alone drains on SIGTERM too.

## Run it over TCP

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp sh run.sh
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

SIGTERM drains it here too: each session gets `close` with code
`DRAINING` and `drain: true`, the running jobs finish and are answered, and
then each session ends.

## Put your own handlers in

`handlers()` in `src/executor.php` maps a job name to a function of the job
and its cancellation:

```php
function handlers(): array
{
    return [
        'resize' => function (Job $job, Cancel $cancel) {
            $job->progress(10);
            $job->log('resizing ' . $job->field('url'));
            foreach (parts_of($job->field('url')) as $part) {
                $cancel->sleep(0); // throws once the attempt is cancelled
                handle($part);
            }
            return ['done' => true];
        },
    ];
}
```

- `$job` has `id`, `name`, `data` (the decoded JSON, objects as
  `stdClass`), `attempt`, `field($key)`, `log($line)` and
  `progress($value)`. A log line and a progress value reach the worker at
  once on `http-stream`, and with the outcome on `http`.
- `$cancel->sleep($ms)` waits without holding up the other requests, and
  throws once the gateway cancels the attempt or its time runs out;
  `$cancel->aborted` says whether it has. The outcome is answered at once
  either way, and the slot is freed when your function returns.
- What you return is the job's result, any value `json_encode` writes (an
  associative array is an object; `new Undefined()` for none). An exception
  fails the attempt, and the queue retries it; `UnrecoverableJobError` fails
  it for good.

**It is one process with one thread.** Each request and each attempt runs in
a fiber of its own, and a fiber gives the others their turn only when it
waits through the loop (`$cancel->sleep`, or `sleep_ms`). A handler that
blocks, on a slow `file_get_contents` or a long computation, holds every
request until it returns: heartbeats stop, and so does the gateway's view of
the executor. For blocking work, run one copy per job
(`EXECUTOR_MAX_CONCURRENCY=1` behind several copies), or hand it to a
process of its own and wait for it with a non-blocking stream.

## How it maps onto the protocol

- **Signing** (`sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `hash_equals`.
- **The store** (`State::$store`): an array with expiry holding each job's
  newest fence, each attempt's outcome by its `idempotencyKey`, and the
  alias `status` reads, for 10 minutes. One thread means the decisions that
  must not interleave (slots, fences, records) need no lock: none of them
  waits.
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
  dropped before the connection closes, so the worker gets the `413`. Lengths
  are counted in UTF-16 units, as the protocol's reference counts them.
- **The tcp binding** (`src/tcp.php`): `tcp_encode` and `tcp_open` are the
  binary frame, a 48-byte header, the payload and an HMAC-SHA256 tag, or on
  a sealed session the payload encrypted with AES-256-GCM
  (`openssl_encrypt`) and its 16-byte tag (`tcp_session_keys`: `hash_hkdf`
  over both nonces, one key per direction). The frame also carries a
  `hello`'s refusal: a `close` at seq 0, with HANDSHAKE, MAC'd with a nonce
  alone; a `close` at seq 0 without HANDSHAKE, or MAC'd with a session's id,
  is refused as `context`. A `TcpSession` is one connection on the loop: the
  preface, a `hello` that must verify under a key (one that does not gets no
  answer: nothing is signed for it), sit within 300 s, carry an unseen nonce
  and offer version 1 (one that does not is refused with a `close` naming
  the reason in the `welcome`'s place, MAC'd with the `hello`'s nonce under
  the key that verified it), a `welcome` MAC'd with the key that verified
  it, then packet numbers that only go up, a repeated frame dropped, a gap
  closed with `SEQUENCE_GAP`, a bare `ack` after the `hello`'s `ackDelayMs`,
  heartbeats, and each attempt in a fiber of its own.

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
- **Its HTTP/1.1 is small**: one request at a time per connection, no
  `Expect: 100-continue`, no pipelining past the current request. A worker
  needs no more; a proxy in front may.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only php
```

That runs every conformance check against it, the `tcp` binding's
included, with the published signature, stream-frame and binary-frame
vectors (sealed ones too) through `sh run.sh --self-test`. Without PHP on
`PATH` it runs in `php:8.5-cli`.
