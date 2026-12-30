# The Kotlin reference executor

A remote executor for @bunnery/jobs in Kotlin, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames over TCP, TLS or a Unix socket, encrypted with AES-256-GCM when
nothing else protects it). It uses the JDK and Kotlin's standard library
alone: `com.sun.net.httpserver`, `java.net`, `javax.net.ssl`,
`javax.crypto`, and the small JSON reader and writer beside it. It has no other dependencies,
so building it needs no network.

- [`src/Executor.kt`](src/Executor.kt): configuration and handlers,
  signing, the store, attempts, streams, validation, the HTTP routes, the
  self-test and the server, top to bottom.
- [`src/Tcp.kt`](src/Tcp.kt): the `tcp` binding: the binary frame,
  sealing, one session per connection, and its server.
- [`src/Json.kt`](src/Json.kt): a strict JSON reader and a writer that
  writes what JavaScript's `JSON.stringify` would. Objects keep their member
  order, and a number keeps its text (`Num`), so a job's data goes back
  exactly as it came.
- [`build.sh`](build.sh): builds `build/executor.jar`, one runnable jar
  with Kotlin's standard library in it.

It needs Java 17 or later, and is checked with Kotlin 2.4.21 on Java 17.0.21
only. It is a port of [the Java executor](../java/README.md), with the
same structure, so the two can be read side by side.

## Build and run it

```bash
sh build.sh
EXECUTOR_SECRET=change-me-to-a-long-random-secret java -jar build/executor.jar
```

`build.sh` uses `kotlinc` when it is on `PATH`. Without it, it uses the
Kotlin compiler that a Gradle distribution carries, found through
`GRADLE_HOME`, which is how it builds in the official `gradle:jdk17` image:

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/work" -w /work \
  gradle:jdk17 sh build.sh
```

That compiler is `kotlin-compiler-embeddable` in Gradle's `lib` folder, a
jar Gradle ships for its own Kotlin build scripts, not a published tool, so
another Gradle release may move or change it. `gradle:jdk17` (Gradle 9.9.4)
carries Kotlin 2.4.21; the version a build used is in the handshake's
`runtime`. For anything beyond trying it out, build with `kotlinc` or a
Gradle build of your own.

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
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp java -jar build/executor.jar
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

`HANDLERS` in `Executor.kt` maps a job name to a `Handler`, a function of the
job and its cancellation that runs on a thread of its own:

```kotlin
"resize" to
    Handler { job, signal ->
        val url = field(job.data, "url") as? String ?: ""
        job.progress(Num.of(10))
        job.log("resizing $url")
        if (signal.waitFor(500)) throw signal.reason!! // your work here
        mapOf("url" to url)
    },
```

- `job` has `id`, `name`, `data` (the parsed JSON: maps, lists, strings,
  `Num`, `Boolean`, `null`), `attempt`, `log(line)` and `progress(value)`. A
  log line and a progress value reach the worker at once on `http-stream`,
  and with the outcome on `http`.
- `signal` is aborted when the gateway cancels the attempt or its time runs
  out. `signal.aborted` says so, `signal.reason` is why, and
  `signal.waitFor(ms)` waits and answers `true` once it is aborted. The
  outcome is answered at once either way, and the slot is freed when your
  function returns.
- What you return is the job's result, as JSON (maps, lists, strings,
  numbers, booleans), or `null` for none. An exception fails the attempt,
  and the queue retries it; `UnrecoverableJobError` fails it for good.

## How it maps onto the protocol

- **Signing** (`sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `MessageDigest.isEqual`, which takes the same time wherever the MACs
  differ.
- **The store**: a map with expiry holding each job's newest fence, each
  attempt's outcome by its `idempotencyKey`, and the alias `status` reads,
  for 10 minutes. The decisions that must not interleave (slots, fences,
  records) take one lock, `LOCK`.
- **Attempts** (`runJob`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run, within the least of
  `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the gateway's
  deadline less the gateway's own `now`.
- **Streams** (`StreamLog`): each frame numbered and MAC'd, written to the
  answer as it is made, the last megabyte kept for a minute so a dropped
  stream can be re-attached from its `Last-Event-ID`.
- **Requests** (`post`): the protocol header, the size, the signature,
  JSON, the version, the schema, then the op. A refusal before the
  signature is checked is never signed. Lengths are counted in UTF-16
  units, as JavaScript counts them.
- **The tcp binding** (`Tcp.kt`): `encodeBinary` and `openBinary` are the
  binary frame, a 48-byte header, the payload and an HMAC-SHA256 tag, or on
  a sealed session the payload encrypted with AES-256-GCM and its 16-byte
  tag (`sessionKeys`: HKDF-SHA256 over both nonces, one key per direction).
  The frame also carries a `hello`'s refusal: a `close` at seq 0, with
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
  proxy, or use `com.sun.net.httpserver.HttpsServer` with your certificate;
  over `tcp`, use its own TLS.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only kotlin
```

That runs every conformance check against it, the `tcp` binding's
included, with the published signature, stream-frame and binary-frame
vectors (sealed ones too) through `java -jar build/executor.jar
--self-test`. Without `kotlinc` on `PATH` it builds and runs in
`gradle:jdk17`. The build treats every compiler warning as an error.
