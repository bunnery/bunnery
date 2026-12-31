# The Node.js reference executor

A remote executor for @bunnery/jobs in plain Node.js, protocol version 1.
It serves three bindings: `http` (one signed JSON answer per request),
`http-stream` (signed frames as the job runs) and `tcp` (one long-lived
session of binary frames over TCP, TLS or a Unix socket, encrypted with
AES-256-GCM when nothing else protects it). It uses Node's own modules
(`node:http`, `node:net`, `node:tls`, `node:crypto`) and nothing else: one
file, [`executor.mjs`](executor.mjs), with no `package.json` and no install.

It is checked on Node.js 24; older majors are not tested.

## Run it

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret node executor.mjs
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

`EXECUTOR_PORT`, `EXECUTOR_HOST` and the other `EXECUTOR_*` variables in
[the folder's README](../README.md#the-contract-every-reference-keeps)
change where it listens and its limits. A comma list in `EXECUTOR_SECRET`
is a rotation list: the first key signs, and any of them verifies.

## Run it over TCP

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp node executor.mjs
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

The `HANDLERS` object near the top maps a job name to an async function:

```js
const HANDLERS = {
  resize: async (job, signal) => {
    job.progress(10);
    job.log(`resizing ${job.data.url}`);
    const image = await resize(job.data.url, { signal });
    return { width: image.width, height: image.height };
  },
};
```

- `job` has `id`, `name`, `data`, `attempt`, `log(line)` and
  `progress(value)`. A log line and a progress value reach the worker at
  once on `http-stream`, and with the outcome on `http`.
- `signal` aborts when the gateway cancels the attempt or its time runs
  out. Pass it on to what you call. The outcome is answered at once
  either way, and the slot is freed when your function returns.
- What you return is the job's result, any JSON. Throwing fails the
  attempt, and the queue retries it; an error named
  `UnrecoverableJobError` fails it for good.

Its names are what the handshake lists, so a worker sends only those.

## How it maps onto the protocol

Each part is a section of `executor.mjs`, in this order:

- **Signing.** `sign` and `verify` implement the HTTP signature:
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, then the MAC matches a key, then the timestamp
  is within 300 s either way, then the signature was not seen before.
  `frame` builds an `http-stream` frame line.
- **The store.** A `Map` with expiry holds three kinds of record for 10
  minutes: each job's newest fence, each attempt's outcome by its
  `idempotencyKey`, and the alias `status` reads by attempt.
- **Attempts.** `runJob` decides each job's fate in this order: no handler,
  a redelivery joining the attempt still running, draining, no free slot,
  a stale fence, an outcome already remembered. Only then does `execute` run
  it, within the least of `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs`
  and the gateway's deadline less the gateway's own `now`.
- **Streams.** `StreamLog` numbers and MACs each frame, keeps the last
  megabyte for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`, and writes to every reader.
- **Validation.** `validate` checks each message against its op's schema
  and answers the issues as a `VALIDATION` problem.
- **Routes.** `post` takes a request through the protocol header, the size,
  the signature, JSON, the version, the schema, and only then the op. A
  refusal before the signature is checked is never signed.
- **The tcp binding.** `encodeBinary` and `openBinary` are the binary frame:
  a 48-byte header, the payload, and an HMAC-SHA256 tag, or the payload
  encrypted with AES-256-GCM and its 16-byte tag on a sealed session
  (`sessionKeys`: HKDF-SHA256 over both nonces, one key per direction). The
  frame also carries a `hello`'s refusal: a `close` at seq 0, with
  HANDSHAKE, MAC'd with a nonce alone; a `close` at seq 0 without HANDSHAKE,
  or MAC'd with a session's id, is refused as `context`. `Session` is one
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
  remembered outcomes live in memory, so a restart forgets them, and two
  copies behind a load balancer do not share them. For more than one
  instance, put them in a shared store with expiry (Redis, a database) and
  keep `runJob`'s order of checks.
- **No WebSocket sessions, no resume and no runs.** Its sessions are the
  `tcp` binding's; a dropped one is not resumed (the worker asks `status` on
  its next session, answered from the store); an invoke of kind `run` gets
  `handler-not-found`.
- **No TLS over HTTP.** Serve the HTTP server behind a TLS-terminating
  proxy, or swap `node:http` for `node:https`; over `tcp`, use its own TLS.
- **No health checks of its own.** `health` and `/readyz` report capacity
  and draining; add your own checks (a database ping) to both.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only node
```

That runs every conformance check against it, the `tcp` binding's
included, with the published signature, stream-frame and binary-frame
vectors (sealed ones too) through `node executor.mjs --self-test`.
