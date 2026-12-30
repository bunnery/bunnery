# The Go reference executor

A remote executor for @bunnery/jobs in Go, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames over TCP, TLS or a Unix socket, encrypted with AES-256-GCM when
nothing else protects it). It uses the standard library alone (`net/http`,
`net`, `crypto/tls`, `crypto/cipher`, `encoding/json`): a module with no
requirements.

- [`main.go`](main.go): configuration, the answers, the routes, the
  self-test and the server.
- [`protocol.go`](protocol.go): what does not depend on HTTP: the signature
  and the replay cache, the stream frame and its negotiation, reading JSON,
  and the messages' validation.
- [`attempts.go`](attempts.go): the handlers, the store of fences and
  remembered attempts, one attempt's run, and the streams.
- [`tcp.go`](tcp.go): the `tcp` binding: the binary frame, sealing, one
  session per connection, and its server.
- [`object.go`](object.go): a JSON object that keeps its members' order, so
  an answer reads like the protocol's transcripts.

It needs Go 1.22 or later, and is checked with Go 1.27 only.

## Build and run it

```bash
go test ./... && go build -o bin/bunjobs-executor .
EXECUTOR_SECRET=change-me-to-a-long-random-secret bin/bunjobs-executor
```

Without Go installed, build it in the official image (the folder mounted,
built as your own user):

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/work" -w /work \
  golang:1.27 go build -o bin/bunjobs-executor .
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

## Run it over TCP

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp bin/bunjobs-executor
```

It prints where it listens, `{"listening":"tcp://127.0.0.1:41235","pid":1234}`,
and a worker connects with that URL alone (no `binding`):

```ts
jobs.remoteWorker("media", {
  url: "tcp://127.0.0.1:41235",
  secret: process.env.EXECUTOR_SECRET!,
});
```

- **TLS:** set `EXECUTOR_TLS_CERT` and `EXECUTOR_TLS_KEY` to PEM files and
  it serves `tcp+tls://` (ALPN `bun-jobs/1`); the worker passes the
  certificate's issuer as `tls.ca` when it is not a public one.
- **A Unix socket:** `EXECUTOR_UNIX=/run/media.sock` serves
  `unix:///run/media.sock` instead of a port.
- **Plain TCP between hosts** is sealed: a session from anywhere but
  loopback has every frame after the handshake encrypted with AES-256-GCM,
  under keys derived from the secret and the two sides' nonces, whether or
  not the worker asked. On loopback it seals only when asked.

## Put your own handlers in

`handlers` in `attempts.go` maps a job name to a `Handler`, a function of
the job and its cancellation; `handlerNames` lists them for the handshake:

```go
var handlerNames = []string{"resize"}

var handlers = map[string]Handler{
	"resize": func(job *Job, cancel *Cancel) (any, error) {
		url, _ := job.Field("url")
		job.Progress(10)
		job.Log(fmt.Sprintf("resizing %v", url))
		for _, part := range partsOf(url) {
			select {
			case <-cancel.Done():
				return nil, cancel.Reason()
			default:
			}
			handle(part)
		}
		return Object{{"done", true}}, nil
	},
}
```

- `job` has `ID`, `Name`, `Data` (the decoded JSON, numbers as
  `json.Number`), `Attempt`, `Field(key)`, `Log(line)` and
  `Progress(value)`. A log line and a progress value reach the worker at
  once on `http-stream`, and with the outcome on `http`.
- `cancel.Done()` closes when the gateway cancels the attempt or its time
  runs out, and `cancel.Sleep(d)` waits unless it does. The outcome is
  answered at once either way, and the slot is freed when your function
  returns, so stop when it closes.
- What you return is the job's result, any value `encoding/json` writes
  (`Undefined` for none). An error fails the attempt, and the queue retries
  it; `Unrecoverable(message)` fails it for good. A panic fails the attempt
  too.

Each attempt runs in a goroutine of its own.

## How it maps onto the protocol

- **Signing** (`sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `hmac.Equal`.
- **The store** (`store`): a map with expiry holding each job's newest
  fence, each attempt's outcome by its `idempotencyKey`, and the alias
  `status` reads, for 10 minutes. The decisions that must not interleave
  (slots, fences, records) take one mutex.
- **Attempts** (`runJob`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run, within the least of
  `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the gateway's
  deadline less the gateway's own `now`.
- **Streams** (`streamLog`): each frame numbered and MAC'd, the last
  megabyte kept for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`, flushed as it is written.
- **Requests** (`post`): the protocol header, the size, the signature,
  JSON, the version, the schema, then the op. A refusal before the
  signature is checked is never signed. Lengths are counted in UTF-16 units,
  as the protocol's reference counts them.
- **The tcp binding** (`tcp.go`): `encodeBinary` and `openBinary` are the
  binary frame, a 48-byte header, the payload and an HMAC-SHA256 tag, or on
  a sealed session the payload encrypted with AES-256-GCM and its 16-byte
  tag (`sessionKeys`: HKDF-SHA256 over both nonces, one key per direction).
  The frame also carries a `hello`'s refusal: a `close` at seq 0, with
  HANDSHAKE, MAC'd with a nonce alone; a `close` at seq 0 without HANDSHAKE,
  or MAC'd with a session's id, is refused as `context`. A `session` is one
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
  proxy, or use `server.ServeTLS` with your certificate; over `tcp`, use its
  own TLS.
- **A job's data is re-encoded**, so its objects' keys come back sorted
  in a result that echoes them. The values are unchanged.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only go
```

That runs every conformance check against it, the `tcp` binding's
included, with the published signature, stream-frame and binary-frame
vectors (sealed ones too) through `bin/bunjobs-executor --self-test`.
Without Go on `PATH` it builds and runs in `golang:1.27`.
