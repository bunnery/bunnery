# The Python reference executor

A remote executor for @bunnery/jobs in Python, protocol version 1 over HTTP.
It serves both bindings, `http` (one signed JSON answer per request) and
`http-stream` (signed frames as the job runs). It uses the standard library
alone (`http.server`, `hmac`, `hashlib`, `json`, `threading`): two files and
no install.

- [`bunjobs_protocol.py`](bunjobs_protocol.py) holds what does not depend on
  HTTP: the signature, the stream frame, the messages' schemas and the
  problem documents. A TCP executor can import the same module.
- [`http_executor.py`](http_executor.py) is the executor: configuration and
  handlers, the store, attempts, streams and the HTTP server.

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

## What it leaves out

- **One process holds the state.** The replay cache, the fences and the
  remembered outcomes live in memory, so a restart forgets them and two
  copies do not share them. For more than one instance, keep them in a
  shared store with expiry and keep `run_job`'s order of checks.
- **No sessions and no runs.** It serves `http` and `http-stream`, not
  WebSocket sessions, and answers an invoke of kind `run` with
  `handler-not-found`.
- **No TLS.** Serve it behind a TLS-terminating proxy, or wrap the server's
  socket with `ssl.SSLContext.wrap_socket`.
- **Length limits count code points**, where the protocol's reference counts
  UTF-16 units, so an id of characters outside the Basic Multilingual Plane
  can be accepted here at a length the TypeScript executor refuses.

## Check it

From the repository's root:

```bash
bun scripts/executors.ts --only python
```

That runs every conformance check against it, including the published
signature and frame vectors through `python3 http_executor.py --self-test`.
