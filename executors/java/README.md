# The Java reference executor

A remote executor for @bunnery/jobs in Java, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames over TCP, TLS or a Unix socket, encrypted with AES-256-GCM when
nothing else protects it). It uses the JDK alone:
`com.sun.net.httpserver` for HTTP, `java.net` and `javax.net.ssl` for TCP
and TLS, `javax.crypto` for the signatures and the encryption, and a small
JSON reader and writer of its own. No build tool and no dependency.

- [`src/Executor.java`](src/Executor.java) is the executor: configuration
  and handlers, signing, the store, attempts, streams, validation and the
  routes.
- [`src/Tcp.java`](src/Tcp.java) is the `tcp` binding: the binary frame,
  sealing, one session per connection, and its server.
- [`src/Json.java`](src/Json.java) reads and writes JSON. Numbers keep their
  text, so a job's data goes back exactly as it came.

It needs Java 17 or later, and is checked on OpenJDK 17 only.

## Run it

```bash
javac -d build src/Json.java src/Executor.java src/Tcp.java
EXECUTOR_SECRET=change-me-to-a-long-random-secret java -cp build Executor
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
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp java -cp build Executor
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
  `EXECUTOR_TLS_KEY` to a PEM PKCS #8 key (EC, RSA or Ed25519) and it serves
  `tcp+tls://` (ALPN `bun-jobs/1`); the worker passes the certificate's
  issuer as `tls.ca` when it is not a public one.
- **A Unix socket:** `EXECUTOR_UNIX=/run/media.sock` serves
  `unix:///run/media.sock` instead of a port.
- **Plain TCP between hosts** is sealed: a session from anywhere but
  loopback has every frame after the handshake encrypted with AES-256-GCM,
  under keys derived from the secret and the two sides' nonces, whether or
  not the worker asked. On loopback it seals only when asked.

## Put your own handlers in

`HANDLERS` maps a job name to a `Handler`, a function of the job and its
cancellation signal:

```java
HANDLERS.put("resize", (job, signal) -> {
  job.progress(Json.Num.of(10));
  job.log("resizing " + Executor.field(job.data(), "url"));
  for (Part part : partsOf(job.data())) {
    if (signal.aborted()) {
      throw signal.reason;
    }
    handle(part);
  }
  return Map.of("done", true);
});
```

- `job` has `id()`, `name()`, `data()`, `attempt()`, `log(line)` and
  `progress(value)`. `data()` is the JSON tree: `Map<String, Object>`,
  `List<Object>`, `String`, `Boolean`, `null` and `Json.Num`. A log line and
  a progress value reach the worker at once on `http-stream`, and with the
  outcome on `http`.
- `signal` is set when the gateway cancels the attempt or its time runs
  out. `signal.waitFor(ms)` sleeps and returns `true` if it was set
  meanwhile. The outcome is answered at once either way, and the slot is
  freed when your handler returns, so check it in long loops.
- What you return is the job's result, as the same kinds of value.
  Throwing fails the attempt, and the queue retries it;
  `UnrecoverableJobError` fails it for good.

## How it maps onto the protocol

- **Signing** (`sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `MessageDigest.isEqual`, which takes the same time wherever the bytes
  differ.
- **The store** (`STORE`): a map with expiry holding each job's newest
  fence, each attempt's outcome by its `idempotencyKey`, and the alias
  `status` reads, for 10 minutes. The decisions that must not interleave
  (slots, fences, records) take one lock.
- **Attempts** (`runJob`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run on a thread of its own, within
  the least of `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the
  gateway's deadline less the gateway's own `now`.
- **Streams** (`StreamLog`): each frame numbered and MAC'd, the last
  megabyte kept for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`.
- **Requests** (`post`): the protocol header, the size, the signature, JSON,
  the version, the schema, then the op. A refusal before the signature is
  checked is never signed.
- **The tcp binding** (`Tcp.java`): `encode` and `open` are the binary
  frame, a 48-byte header, the payload and an HMAC-SHA256 tag, or on a
  sealed session the payload encrypted with AES-256-GCM and its 16-byte tag
  (`sessionKeys`: HKDF-SHA256 over both nonces, one key per direction). The
  frame also carries a `hello`'s refusal: a `close` at seq 0, with
  HANDSHAKE, MAC'd with a nonce alone; a `close` at seq 0 without HANDSHAKE,
  or MAC'd with a session's id, is refused as `context`. A `Session` is one
  connection: the preface, a `hello` that must verify under a key (one that
  does not gets no answer: nothing is signed for it), sit within 300 s,
  carry an unseen nonce and offer version 1 (one that does not is refused
  with a `close` naming the reason in the `welcome`'s place, MAC'd with the
  `hello`'s nonce under the key that verified it), a `welcome` MAC'd with
  the key that verified it, then packet numbers that only go up, a repeated
  frame dropped, a gap closed with `SEQUENCE_GAP`, a bare `ack` after the
  `hello`'s `ackDelayMs`, heartbeats, and on SIGTERM a `close DRAINING` with
  `drain: true` while the running jobs finish.
- **Drain**: SIGTERM runs a shutdown hook that stops accepting work, waits
  for the attempts and answers in progress (at most
  `EXECUTOR_DRAIN_GRACE_MS`), then exits with status 0.

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `runJob`'s order of checks.
- **No WebSocket sessions, no resume and no runs.** Its sessions are the
  `tcp` binding's; a dropped one is not resumed (the worker asks `status` on
  its next session, answered from the store); an invoke of kind `run` gets
  `handler-not-found`.
- **No TLS over HTTP.** Serve the HTTP server behind a TLS-terminating
  proxy, or use `com.sun.net.httpserver.HttpsServer` with your own
  `SSLContext`; over `tcp`, use its own TLS.
- **No error stack.** A failed attempt's error carries its name and message
  only.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only java
```

That builds it with `javac -Xlint:all -Werror` and runs every conformance
check against it, the `tcp` binding's included, with the published
signature, stream-frame and binary-frame vectors (sealed ones too) through
`java -cp build Executor --self-test`.
