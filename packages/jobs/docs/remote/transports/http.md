# The `http` binding

Each attempt is one signed `POST` to the executor, answered once, when the
job ends, with its outcome (and its progress and log lines in it). It works
through anything that carries an ordinary HTTP request: a load balancer, a
platform's gateway, a proxy that buffers.

## Setting it up

```ts
import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "app" });

jobs.remoteWorker("media", {
  url: "https://media.example.com/jobs",
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  binding: "http",
});

// Every remote job gets a timeout: over http nothing else ends an attempt
// whose executor stops answering.
await jobs.queue("media").add("resize", { src: "a.png" }, { timeout: 120_000 });
```

The executor needs nothing for it: every `createRemoteExecutor()` answers
`http`. See [the executor guide](../executor-guide.md).

## Timeouts on the way

The connection is silent from the request until the answer, for as long as
the job runs. So:

- **Every idle timeout between the two must outlast the longest job**: the
  load balancer's, the platform gateway's, the reverse proxy's, and the
  executor's own server's. `serveHttp()` turns Bun's idle timer off for the
  executor's requests; a plain `Bun.serve` needs `idleTimeout: 255` (its
  most), and a job longer than that needs `serveHttp()`.
- **An answer cut by one of them is not lost work.** The worker asks the
  executor what became of the attempt (`status`) and settles it from the
  answer, so a cut costs a round trip, not a rerun, when the executor keeps
  its records.
- **The worker's `timeout`** (the executor's `maxDurationMs` unless set)
  bounds one attempt, transport tries included; the job's own `timeout`
  still applies and is sent with it.

## Over HTTP/2 or HTTP/3

`httpVersion: "2"` sends every request over HTTP/2, so concurrent invokes
share one connection instead of opening one each; `"3"` sends them over
HTTP/3 (QUIC). Both are experimental. The executor must serve the version:

```ts
import { BunJobs } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

// The executor: HTTP/2 beside HTTP/1.1, over TLS.
const executor = createRemoteExecutor({
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  handlers: { resize: async (job) => job.data },
});
serveHttp(executor, {
  tls: { cert: Bun.file("cert.pem"), key: Bun.file("key.pem") },
  http2: true,
});

// The worker.
const jobs = new BunJobs({ namespace: "app" });
jobs.remoteWorker("media", {
  url: "https://media.example.com/jobs",
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  httpVersion: "2",
});
```

HTTP/2 needs an `https:` url (Bun's `fetch` does not speak h2c). HTTP/3
needs an executor on `serveHttp(executor, { http3: true, tls })`, a path
that carries UDP to its port, and, when the worker's target sets `tls`, Bun
1.5.0 or later on the worker; without `tls` any Bun sends it (on 1.4.x,
tested only with a private certificate the process trusted). With `http2`
and `http3` both, the TCP port answers HTTP/1.1 and HTTP/2, its answers
name the HTTP/3 port in `Alt-Svc`, and the UDP port answers HTTP/3: each
worker gets the version it asked for. Nothing on the wire changes, so the
same executor answers HTTP/1.1 workers too. `serveHttp({ http2: true })`
without `tls` serves h2c for a front end that speaks it to its backend
(Cloud Run's end-to-end HTTP/2); the worker still reaches that front end
over `https:`.

## What you see

- The job's progress and log lines arrive with its outcome, written to the
  job then.
- The worker's record says `remote.binding: "http"`, and its health is
  `degraded` with the reason `no-in-attempt-reporting`, since nothing can be
  reported while an attempt runs. When the worker chose `http` because a
  path holds streams back, the reason is `buffering` instead
  ([Health](../health.md)).

## When things go wrong

| What happens | What the worker does |
|---|---|
| A 401 or 403 (a wrong secret, a clock more than 5 minutes off), a 404, a 405, a redirect, a protocol the two do not share, an answer whose signature does not verify | opens the breaker at once; attempts wait in their claims, their leases renewed, and no job fails |
| A 429, a 503 with `BUSY` or `DRAINING`, or a job turned away as `BUSY`, `DRAINING` or `DUPLICATE_RUNNING` | waits for its `retry-after` (else a backoff) and sends again, in the same claim, counting nothing |
| A connection error, a timeout, a 5xx | asks the executor what became of the attempt, when it keeps outcomes, and settles from its answer; otherwise sends the same attempt again (same idempotency key and fence), up to `transportRetry.attempts` tries |
| Those tries used up | the attempt fails with `RemoteEndpointError` and retries per the job's `attempts` |
| A job turned away as `STALE_FENCE` (a newer claim reached the executor) | the attempt fails with `RemoteEndpointError` at once |
| The executor hangs, or its machine is paused | the attempt ends at the job's `timeout`, or the worker's `timeout` (the executor's `maxDurationMs`) |

Five transport failures in a row open the breaker too. A platform that
kills the executor's process mid-job looks the same as a hang: the answer
never comes, and the last row applies.

## Moving to `http-stream`

Remove `binding: "http"`. The worker checks with a canary whether the path
delivers a stream as it is sent, and streams when it does; see
[`http-stream`](http-stream.md).
