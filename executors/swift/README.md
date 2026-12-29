# The Swift reference executor

A remote executor for @bunnery/jobs in Swift, protocol version 1 over HTTP.
It serves both bindings, `http` (one signed JSON answer per request) and
`http-stream` (signed frames as the job runs). It uses Foundation, Dispatch
and Glibc alone, and the package has no dependencies, so building it needs
no network.

- [`Sources/Executor.swift`](Sources/Executor.swift): configuration, the
  handlers, the store of fences and remembered attempts, one attempt's run,
  the streams, the answers, the routes, the self-test and the server.
- [`Sources/Protocol.swift`](Sources/Protocol.swift): what does not depend
  on HTTP: the signature and the replay cache, the stream frame and its
  negotiation, and the messages' validation.
- [`Sources/Http.swift`](Sources/Http.swift): a small HTTP/1.1 server on
  sockets, one thread per connection, since Foundation on Linux has none.
- [`Sources/JSON.swift`](Sources/JSON.swift): a JSON value that keeps its
  members in order, with a strict parser and a writer that writes what
  JavaScript's `JSON.stringify` would. Foundation's `JSONSerialization`
  loses the order and reads `true` and `1` alike.
- [`Sources/Crypto.swift`](Sources/Crypto.swift): SHA-256 and HMAC-SHA256,
  since Foundation on Linux has neither (CryptoKit is Apple's, and
  swift-crypto would be a dependency). The self-test holds them to the
  protocol's published vectors.

It runs on Linux, needs Swift 5.9 or later, and is checked with Swift 6.1.3
only.

## Build and run it

```bash
swift build -c release
EXECUTOR_SECRET=change-me-to-a-long-random-secret .build/release/bunjobs-executor
```

Without Swift installed, build it in the official image (the folder
mounted, built as your own user):

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/work" -w /work \
  swift:6.1 swift build -c release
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

## Put your own handlers in

`handlers` in `Executor.swift` maps a job name to a `Handler`, a function of
the job and its cancellation that runs on a thread of its own:

```swift
"resize": { job, cancel in
    let url = job.field("url")?.string ?? ""
    job.progress(10)
    job.log("resizing \(url)")
    try cancel.sleep(500)  // your work here; check cancel.aborted as you go
    return .object(JObject(["url": .string(url)]))
},
```

- `job` has `id`, `name`, `data` (the parsed `JSON`), `hasData`, `attempt`,
  `field(key)`, `log(line)` and `progress(value)`. A log line and a progress
  value reach the worker at once on `http-stream`, and with the outcome on
  `http`. Add the name to `handlerNames` too: it is the list the handshake
  sends.
- `cancel` is aborted when the gateway cancels the attempt or its time runs
  out. `cancel.aborted` says so, `cancel.reason` is why, and
  `cancel.sleep(ms)` waits unless it is aborted, then throws the reason. The
  outcome is answered at once either way, and the slot is freed when your
  function returns.
- What you return is the job's result, any `JSON`, or `nil` for none. A
  thrown `JobError.failed(message)` (or any other error) fails the attempt,
  and the queue retries it; `JobError.unrecoverable(message)` fails it for
  good.

## How it maps onto the protocol

- **Signing** (`Protocol.sign`, `Protocol.verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison takes
  a time that depends only on the MAC's length.
- **The store**: a dictionary with expiry holding each job's newest fence,
  each attempt's outcome by its `idempotencyKey`, and the alias `status`
  reads, for 10 minutes. The decisions that must not interleave (slots,
  fences, records) take one lock, `gate`.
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
  signature is checked is never signed. A body over the limit is read and
  dropped before the `413`, so the client receives the answer rather than a
  reset. Lengths are counted in UTF-16 units, as JavaScript counts them.

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `runJob`'s order of checks.
- **No sessions and no runs.** It serves `http` and `http-stream`, not
  WebSocket sessions, and answers an invoke of kind `run` with
  `handler-not-found`.
- **No TLS here.** Serve it behind a TLS-terminating proxy.
- **Linux only.** The server's sockets are Glibc's; on macOS they would need
  Darwin's.
- **A lone surrogate escape** in a string (`"\ud800"`) is refused as not
  JSON, since a Swift `String` cannot hold one; JavaScript's parser keeps
  it.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only swift
```

That runs every conformance check against it, including the published
signature and frame vectors through `.build/release/bunjobs-executor
--self-test`. Without Swift on `PATH` it builds and runs in `swift:6.1`.
`swift format lint -r Sources` reads the folder's `.swift-format`.
