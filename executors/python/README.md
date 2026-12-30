# The Python reference executor

A remote executor for @bunnery/jobs in Python, protocol version 1. It serves
three bindings: `http` (one signed JSON answer per request), `http-stream`
(signed frames as the job runs) and `tcp` (one long-lived session of binary
frames, over TCP, TLS or a Unix socket). It uses the standard library alone
(`http.server`, `socket`, `ssl`, `hmac`, `hashlib`, `json`, `threading`):
three files and no install.

- [`bunjobs_protocol.py`](bunjobs_protocol.py) holds what does not depend on
  the transport: the signature, the stream frame, the binary frame, the
  messages' schemas and the problem documents.
- [`http_executor.py`](http_executor.py) is the executor: configuration and
  handlers, the store, attempts, streams and the HTTP server.
- [`tcp_executor.py`](tcp_executor.py) serves the same handlers, store and
  attempts over the `tcp` binding: the handshake, the session's numbering
  and acknowledgements, heartbeats and the drain.

It needs Python 3.10 or later, and is checked on Python 3.14 only.

## Run it

```bash
EXECUTOR_SECRET=change-me-to-a-long-random-secret python3 http_executor.py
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
EXECUTOR_SECRET=change-me-to-a-long-random-secret python3 tcp_executor.py
```

It prints where it listens, `{"listening":"tcp://127.0.0.1:41235","pid":1234}`,
and a worker connects with that URL alone:

```ts
jobs.remoteWorker("media", {
  url: "tcp://127.0.0.1:41235",
  secret: process.env.EXECUTOR_SECRET!,
});
```

- **On another host, use TLS.** Set `EXECUTOR_TLS_CERT` and
  `EXECUTOR_TLS_KEY` to PEM files and it serves `tcp+tls://` (ALPN
  `bun-jobs/1`). The worker passes the certificate's issuer as `tls.ca`
  when it is not a public one.
- **On the same host, a Unix socket.** `EXECUTOR_UNIX=/run/media.sock`
  serves `unix:///run/media.sock` instead of a port; the socket's file
  permissions decide who may connect.
- **Plain `tcp://` is for loopback only.** A plain session from another
  address would need sealing (AES-256-GCM), which Python's standard library
  does not have, so this executor closes one instead, and closes a `hello`
  that asks for sealing.

## Put your own handlers in

`HANDLERS` maps a job name to a function of the job and its cancellation
signal:

```python
def resize(job: Job, cancel: Signal) -> Any:
    job.progress(10)
    job.log(f"resizing {job.data['url']}")
    for part in parts_of(job.data["url"]):
        if cancel.aborted:
            raise cancel.reason
        handle(part)
    return {"done": True}

HANDLERS = {"resize": resize}
```

- `job` has `id`, `name`, `data`, `attempt`, `log(line)` and
  `progress(value)`. A log line and a progress value reach the worker at
  once on `http-stream`, and with the outcome on `http`.
- `cancel` is set when the gateway cancels the attempt or its time runs
  out. `cancel.wait(seconds)` sleeps and returns `True` if it was set
  meanwhile. The outcome is answered at once either way, and the slot is
  freed when your function returns, so check it in long loops.
- What you return is the job's result, any JSON. Raising fails the attempt,
  and the queue retries it; `UnrecoverableJobError` fails it for good.

Each attempt runs in a thread of its own, so a handler that holds the GIL
for long slows the others. Hand CPU-bound work to a process pool from your
handler.

## How it maps onto the protocol

- **Signing** (`bunjobs_protocol.sign`, `verify`): the HTTP signature,
  `t=<seconds>,v1=<hex HMAC-SHA256>` over `t "." q|r "." body`, or over the
  `bun-jobs-id` for a bodyless `GET`. The checks run in the protocol's
  order: the header parses, the MAC matches a key, the timestamp is within
  300 s either way, the signature was not seen before. The comparison is
  `hmac.compare_digest`.
- **The store** (`STORE`): a dictionary with expiry holding each job's
  newest fence, each attempt's outcome by its `idempotencyKey`, and the
  alias `status` reads, for 10 minutes. The decisions that must not
  interleave (slots, fences, records) take one lock.
- **Attempts** (`run_job`, `execute`): no handler, a redelivery joining the
  attempt still running, draining, no free slot, a stale fence, an outcome
  already remembered, and only then a run, within the least of
  `EXECUTOR_MAX_DURATION_MS`, the job's `timeoutMs` and the gateway's
  deadline less the gateway's own `now`.
- **Streams** (`StreamLog`): each frame numbered and MAC'd, the last
  megabyte kept for a minute so a dropped stream can be re-attached from its
  `Last-Event-ID`, written as chunked transfer encoding.
- **Requests** (`Handler.post`): the protocol header, the size, the
  signature, JSON, the version, the schema, then the op. A refusal before
  the signature is checked is never signed.
- **Binary frames** (`bunjobs_protocol.encode_binary`, `open_binary`): the
  48-byte header, the payload and an HMAC-SHA256 tag over the session id,
  the direction, the header and the payload. Opening checks in the
  protocol's order: the size, the shape, the tag against every key, then the
  frame's context, and names the refusal (`too-large`, `malformed`, `mac`,
  `context`). It also carries a `hello`'s refusal: a `close` at seq 0, with
  HANDSHAKE, MAC'd with the `hello`'s nonce alone; a `close` at seq 0
  without HANDSHAKE, or MAC'd with a session's id, is refused as `context`.
- **Sessions** (`tcp_executor.Session`): the preface, then a `hello` that
  must verify under a key (one that does not gets no answer: nothing is
  signed for it), sit within 300 s, carry an unseen nonce and offer version
  1 (one that does not is refused with a `close` naming the reason in the
  `welcome`'s place, MAC'd with the `hello`'s nonce under the key that
  verified it). The `welcome` is MAC'd with the key that verified the
  `hello`. Each frame after it has a packet number that only goes up, and a
  sequenced one the next number: a repeat is dropped, a gap closes the
  session with `SEQUENCE_GAP`. What it received and has not yet acknowledged
  is acknowledged by a bare `ack` after the `hello`'s `ackDelayMs`. On
  SIGTERM each session is told `close DRAINING` with `drain: true`, refuses
  new jobs and still delivers the running ones' outcomes.

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `run_job`'s order of checks.
- **No WebSocket sessions and no runs.** Its sessions are the `tcp`
  binding's, and it answers an invoke of kind `run` with
  `handler-not-found`.
- **No sealing, and no resume.** Over TCP it serves TLS, a Unix socket or
  loopback, never a sealed plain session (above). A session that drops is
  not resumed: the worker opens a new one and asks `status` about the
  attempts it had sent, which are answered from the store.
- **No TLS over HTTP.** Serve `http_executor.py` behind a TLS-terminating
  proxy, or use `tcp_executor.py`'s TLS.
- **Length limits count code points**, where the protocol's reference counts
  UTF-16 units, so an id of characters outside the Basic Multilingual Plane
  can be accepted here at a length the TypeScript executor refuses.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only python
```

That runs every conformance check against it, the `tcp` binding's
included, with the published signature, stream-frame and binary-frame
vectors through `python3 http_executor.py --self-test`.
