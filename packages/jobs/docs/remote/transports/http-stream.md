# The `http-stream` binding

Each attempt is the same signed `POST` as over [`http`](http.md), but the
executor answers with a stream of signed frames as the job runs: `accepted`
when it starts, each `job.updateProgress()` and `job.log()` as the handler
makes them, a `heartbeat` while it is quiet, then the outcome. The worker
writes progress and logs to the job as they arrive, each once (the
outcome's own copy is not applied again, so a `progress` listener hears each
value once), and knows within a few seconds when an executor stops
answering.

## Setting it up

Nothing, on either side, in the usual case: every `createRemoteExecutor()`
can stream, and a worker with no `binding` streams once it has checked the
path.

```ts
import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "app" });

jobs.remoteWorker("media", {
  url: "https://media.example.com/jobs",
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  // binding left out: streams when the path allows it.
  heartbeat: { keepaliveMs: 5_000 },
});
```

Set `binding: "http-stream"` to insist: an executor that cannot stream is
then refused (the breaker opens, attempts wait), rather than used without
it.

## The check before streaming

Before its first streamed invoke, and again with each fresh handshake, the
worker sends the executor's canary job, whose progress frames are 100 ms
apart. If they arrive together with its result, something on the way holds
streams back until they end: a proxy, a load balancer, a platform's
gateway. The worker then logs one `warn` naming it, asks for one answer per
attempt instead, and its health says `degraded` (`buffering`). Once a later
check sees the frames arrive live, it streams again.

Common causes, and their fix:

- **nginx** buffers proxied responses: `proxy_buffering off;` for the
  executor's location (the executor also sends `x-accel-buffering: no`,
  which nginx honours).
- **A compressing proxy** waits for a full block: leave
  `text/event-stream` uncompressed.
- **A platform that returns one body per invocation** cannot stream at all:
  use [`http`](http.md) there.

Under `binding: "http-stream"` the stream is kept over a buffering path,
and the answers arrive whole at the end; liveness is not enforced then,
since nothing arrives to judge it by.

## Liveness

The executor sends a `heartbeat` listing what runs at least every 5
seconds (its `heartbeatMs`). On the worker:

- **`heartbeat.keepaliveMs`** (10 s by default) is the interval it expects.
- **A stream silent for `heartbeat.livenessTimeoutMs`** (2.5 × the
  keepalive) counts as cut, and is asked for again (below).
- **An attempt the executor stops listing in its heartbeats** for
  `heartbeat.attemptSilenceMs` (3 × the keepalive), while the stream itself
  goes on, is asked about with `status`.

So an executor that is stopped or hung (its process paused, its machine
frozen, a handler blocking its event loop) is found lost
`livenessTimeoutMs` plus one keepalive after its last frame, about 35
seconds by default, not at the job's `timeout`.

Every idle timeout on the way must be longer than the heartbeat interval:
5 seconds is short enough for nearly every load balancer.

## Over HTTP/2 or HTTP/3

A stream runs over HTTP/2 or HTTP/3 as over HTTP/1.1, with
`httpVersion: "2"` or `"3"` (experimental; see [the `http`
binding](http.md#over-http2-or-http3)): each streamed answer is a stream of
its own on the shared connection, and its frames arrive as the job runs.
Some load balancers do not count HTTP/2 `PING`s toward their idle timer;
the stream's heartbeats are what keeps it open there.

## A cut stream

When the connection drops mid-stream and the executor advertises
`stream-resume` (every `createRemoteExecutor()` does), the worker asks for
the rest (`GET <url>?stream=<invoke id>` with `Last-Event-ID`, signed) and
asks the attempt's status, waiting at most one `heartbeat.keepaliveMs` for
an answer, up to `transportRetry.attempts` times:

- the executor still holds the stream: the worker carries on from the next
  frame, with nothing applied twice;
- it no longer does (it keeps a finished stream's frames for a minute, in
  memory, on the instance that ran it): the attempt is settled from its
  status, or sent again if it never started;
- it answers neither: an attempt it had started ends as lost
  (`RemoteAttemptLostError`, retryable), and is retried as the job's retry
  policy says.

Behind a load balancer, a re-attach may reach another instance, which does
not hold the stream; the status answer then decides, so give the executors
a shared `store`.

## Every frame is checked

Each frame carries its own MAC, under the invoke's id, and a sequence
number. A frame that does not verify (the first one, or three in a row)
opens the breaker, and no job is failed for it. A frame seen twice is
dropped; a gap in the numbers cuts the stream, which is then asked for
again from the last frame delivered.
