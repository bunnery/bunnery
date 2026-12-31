# The `sse` binding

A session over plain HTTP/1.1, for a path that carries ordinary requests
and streamed answers but strips or refuses WebSockets. The worker opens
one event stream to the executor and keeps it: every attempt's
confirmation, progress, logs and outcome arrive on it as events, and the
worker's own frames (the invokes, acknowledgements, pings) go as small
signed `POST`s. An attempt costs a frame, not a request held open.

**It needs one executor instance**, or routing that sends every request of
a session to the same one. The sessions live in the executor process's
memory. A request that reaches another instance is answered `409
SESSION_ELSEWHERE`, and the worker gives the binding up for
[`http-stream`](http-stream.md) (below). That is why the worker never picks
it by itself: you ask for it.

## Setting it up

The executor needs nothing new: `createRemoteExecutor()` serves the binding
from its fetch handler, wherever it is mounted (`Bun.serve`, `serveHttp()`,
a platform's fetch handler). The worker asks for it with `binding: "sse"`:

```ts
import { BunJobs } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";

const secret = process.env.BUN_JOBS_SECRET!; // at least 32 bytes

// The executor, one long-lived instance.
const executor = createRemoteExecutor({
  secret,
  handlers: { resize: async (job) => ({ resized: job.id }) },
});
Bun.serve({ port: 8080, idleTimeout: 255, fetch: executor });

// The worker.
const jobs = new BunJobs({ namespace: "app" });
jobs.remoteWorker("media", {
  url: "https://media.example.com/jobs",
  binding: "sse",
  secret,
});
```

The url is `https:` (or `http:` to a loopback address), and the binding
takes no provider. The record's `remote.binding` reads `"sse"`, and
`remote.sessions` counts the sessions open, resumed and lost.

## What travels

- **The open**: `POST <url>?session=open`, `accept: text/event-stream`,
  its body the session's `hello`. It is signed like any request, and the
  executor answers a `200` event stream whose first event is its
  `welcome`. An executor that refuses the `hello` (another key, a clock
  more than five minutes off) answers the problem instead, and the worker's
  breaker opens at once, naming why.
- **The executor's frames**: one event each, on that stream. Its
  heartbeats are frames too, every few seconds, which keeps a proxy's idle
  timer from closing the stream.
- **The worker's frames**: `POST <url>?session=<session id>`, answered
  `204`. Each is signed over the session's id and its body, so a caller who
  learns a session's id still cannot post a frame into it, and a request
  cannot be replayed. One goes at a time; what the worker sends meanwhile
  goes together in the next, one frame per line, so frames never overtake
  each other.

Every frame is MAC'd and numbered as on any session: a frame copied from
one session into another does not verify, and one sent twice is dropped.

## A dropped stream

A stream that drops is opened again with a new `POST ?session=open` whose
`hello` names the session, for `heartbeat.resumeWindowMs` (30 seconds by
default). That open also carries `Last-Event-ID`, the `id` of the last
event the session took in order, as an event stream's client would send
it; it is informative only: the request's signature does not cover it, and
the executor resumes from what the signed `hello` says. The executor
answers that it resumed it, both sides send again what the other had not
received, and the attempts run on, once. A request
of the worker's that fails ends the stream the same way, and its frames
are sent again on the resumed one. When the executor no longer has the
session (it restarted), it opens a new one, and the worker asks each
attempt it had sent about with `status`.

## Several instances: the fallback

When one of the worker's `POST`s is answered `409 SESSION_ELSEWHERE`, the
request reached an instance that does not hold the session. The worker
then, once:

1. logs a `warn` ("The remote executor at … cannot hold sse sessions"),
2. ends its sessions without resuming them, and asks about the attempts
   they carried with `status` over plain HTTP, which settles each from the
   executor's record or sends it again,
3. sends new work over `http-stream` from then on, and its record's
   `remote.binding` says so.

It does not try `sse` again until it restarts. Behind a load balancer that
spreads requests, use `http-stream` (or a WebSocket with sticky routing)
instead.

## What it does not do

- It is single-instance: the executor's sessions are an in-memory map in
  one process. Nothing shares them between instances.
- A worker's `POST` per batch of frames is a request each way; on a fast
  path with many tiny attempts a WebSocket costs less.
- A host that buffers streamed answers holds the executor's frames back,
  the `welcome` among them, so no session opens there. Such a host cannot
  carry this binding; `http` is the one that works there.

The bytes on the wire are specified in [the protocol's Appendix
I](../PROTOCOL.md#appendix-i-the-sse-binding).
