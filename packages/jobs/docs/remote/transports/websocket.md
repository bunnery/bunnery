# The `ws` binding

Each worker session runs over one WebSocket: the worker dials the executor,
the upgrade names the subprotocol `bun-jobs.v1` and is signed, and every
session frame after it is one text message. Many attempts share the socket,
each with its progress, logs and outcome on it as the job runs, and a
dropped socket is dialled again and the session resumed where it stopped.

Use it when attempts are many and short, where a request each costs more
than the work, or when a platform keeps WebSockets open and cuts quiet
HTTP requests. Use [`http`](http.md) or [`http-stream`](http-stream.md)
where WebSockets do not reach the executor.

## Setting it up

The executor, with `serveWebSocket()` from `@bunnery/jobs/remote/serve`:

```ts
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveWebSocket } from "@bunnery/jobs/remote/serve";

const executor = createRemoteExecutor({
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  handlers: { resize: async (job) => ({ resized: job.id }) },
});
const server = serveWebSocket(executor, { path: "/jobs" });
```

The worker, with a `wss:` url:

```ts
import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "app" });

jobs.remoteWorker("media", {
  url: "wss://media.example.com/jobs",
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
});
```

Or with `wsExecute()` from `@bunnery/jobs/providers/ws`, to add a platform's
own headers to the upgrade or to bound how much a socket may hold unsent:

```ts
import { BunJobs } from "@bunnery/jobs";
import { wsExecute } from "@bunnery/jobs/providers/ws";

const jobs = new BunJobs({ namespace: "app" });

jobs.remoteWorker("media", {
  provider: wsExecute({
    url: "wss://media.example.com/jobs",
    headers: { authorization: `Bearer ${process.env.PLATFORM_TOKEN}` },
    maxBufferedBytes: 1_048_576,
  }),
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
});
```

`ws:` is accepted only to a loopback address. For an executor on the same
machine, `serveWebSocket(executor, { unix: "/run/media.sock" })` and a
worker url of `ws+unix:///run/media.sock` keep the traffic off the network.

## The upgrade

The upgrade is a `GET` that carries what the signed handshake `GET` does: a
fresh `bun-jobs-id` and its `bun-jobs-signature`, and `bun-jobs-protocol`.
`serveWebSocket` checks them with the executor's own keys before any socket
opens, and answers:

| Status | When |
|---|---|
| `101` | Signed, offering `bun-jobs.v1`: the socket opens, and the worker's first message is its `hello`. |
| `401` | Unsigned, signed with another key, more than 300 seconds old or new, or replayed. |
| `400` | The upgrade does not offer the subprotocol `bun-jobs.v1`. |
| `404` | An upgrade to a path other than the mount. |
| `426` | A plain request to the mount. `/healthz` and `/readyz` are answered as by `serveHttp()`. |

The session's own `hello` is signed too, so a server in front that checks
nothing still cannot open a session.

## Liveness and resumption

The executor sends a `heartbeat` at least every keepalive interval
(`heartbeat.keepaliveMs`, 10 seconds by default), and the worker pings a
quiet socket. A socket silent for `heartbeat.livenessTimeoutMs` is dropped,
whatever Bun's own WebSocket pings say: a paused peer can leave a socket
that still looks open.

A dropped socket is dialled again, with a new signed upgrade, for
`heartbeat.resumeWindowMs` (30 seconds by default), and the session resumed
on the new one: each side sends again what the other had not received, the
attempts run on, once, and the worker's record counts it `resumed`. That
needs the new socket to reach **the same executor**: one instance, or a
sticky route in front of several. When it reaches another, or the executor
restarted, the executor answers with a new session, and the worker asks
`status` about the old one's attempts; the default idempotency store answers
for those that finished.

## Close codes

Each socket closes with the reason the session ended:

| Code | Meaning |
|---|---|
| `1000` | The session ended as agreed. |
| `4400` | A message the protocol does not allow: a binary message, a frame out of sequence. |
| `4401` | A signature failed. |
| `4403` | A listening worker does not accept this executor: its name (`EXECUTOR_UNKNOWN`), or the isolation it declares (`ISOLATION_REQUIRED`). |
| `4408` | The peer went silent past the liveness timeout. |
| `4409` | A resume of the session on another socket took it over. |
| `4413` | A message over the largest the other side takes. |
| `4429` | The executor is at capacity, or Bun dropped a send. |
| `4503` | The executor is draining: no new work. |

## Sizes and back-pressure

`serveWebSocket`'s `maxMessageBytes` (1 MiB by default) is the largest
message a worker may send. The session's `welcome` tells the worker, which
refuses a larger frame itself before sending it: Bun closes a socket that
receives one, with no reason given.

Both sides bound what a socket may hold unsent. The executor waits for a
socket to drain above its `maxBufferedBytes` (1 MiB), and a send Bun drops
anyway ends the socket with `4429`, so the session resumes rather than lose
the frame. Bun's WebSocket client buffers without a limit, so the worker
waits above `wsExecute`'s `maxBufferedBytes` (1 MiB).

## On the way

- **HTTP/1.1 only.** WebSockets over HTTP/2 or HTTP/3 are not carried: a
  path that speaks only HTTP/2 to the executor cannot carry this binding.
- **Idle timeouts** shorter than the keepalive cut a quiet socket; the
  session resumes, but set the keepalive under the shortest one on the
  path.
- **A load balancer that closes active WebSockets** at a fixed request
  timeout (some do, at 30 seconds) cuts every long session: the sessions
  resume each time, which works but costs a reconnect per cut.

## Executors that dial in: `ws-reverse`

Turned around, the worker listens and each executor dials out to it, for an
executor that cannot be reached (behind NAT, ingress off). Give the remote
target `listen` with a `wss:` address and its certificate, or `ws:` on a
loopback address, or `ws+unix:///path`, and no provider; or use `wsListen`
from `@bunnery/jobs/providers/ws`, which carries the address itself:

```ts
import { BunJobs } from "@bunnery/jobs";
import { wsListen } from "@bunnery/jobs/providers/ws";

const jobs = new BunJobs({ namespace: "app" });

const worker = jobs.remoteWorker("media", {
  listen: {
    url: "wss://0.0.0.0:8443/bun-jobs",
    tls: { cert: process.env.LISTEN_CERT!, key: process.env.LISTEN_KEY! },
    executors: ["media-executor"],
  },
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
});
// or, with the address in the provider:
const same = jobs.remoteWorker("media", {
  provider: wsListen({ listen: "ws://127.0.0.1:8080/bun-jobs" }),
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
});
```

- **The executor's `hello` is what is checked**, not the upgrade: its
  signature, clock and nonce, then its name against `executors`. A refused
  executor's socket closes with `4403` (`EXECUTOR_UNKNOWN`) or the
  signature's `4401`, and the worker logs a `warn` naming the code.
- **The listener refuses before a socket opens** an upgrade without the
  subprotocol (`400`), another path (`404`) and a plain request (`426`).
- **Stopping the worker** closes every executor's socket with `4503`.
- **A resume needs the same worker.** Behind one shared address, set
  `advertise` to each worker's own, which the executor redials first.
- `wsListen` takes `listen` and `maxBufferedBytes` (1 MiB by default);
  `executors` and `advertise` come with a target's own `listen`, so a
  target takes one or the other.

### Many queues on an application's own server: the worker gateway

`createWorkerGateway()`, from `@bunnery/jobs/gateway`, serves the executors
of many queues from one path of an application you already run, rather than
a port per queue. Executors dial `<basePath>/queues/<queue>`, with the same
`dialWebSocket` and the same subprotocol; each queue has a remote worker of
its own behind it.

```ts
import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { BunHttpAdapter } from "@bunnery/common";

const jobs = new BunJobs({ namespace: "app" });
const app = new BunHttpAdapter();

const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret: process.env.GATEWAY_SECRET! }],
  queues: { reports: {}, media: { requireIsolation: "gvisor" } },
});
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
```

- **Its answers:** `404` for a queue it does not serve, `400`
  (`VALIDATION`) for an upgrade without `bun-jobs.v1`, `426` for a plain
  request, and after `close()` `503` (`DRAINING`). `GET
  <basePath>/healthz` is `200` with each queue's sessions, and `503` once
  closed.
- **`requireIsolation`** refuses an executor whose declared `isolation`
  (`createRemoteExecutor({ isolation })`) falls short, with close `4403`
  and the code `ISOLATION_REQUIRED`. It trusts what an executor holding a
  valid key declares about itself and cannot verify it: a policy guard,
  not proof of isolation.
- **A plain `Bun.serve` host** passes requests to
  `gateway.upgrade(req, server)` and `gateway.handler` as its `websocket`;
  on Nest, `BunJobsGatewayModule` from `@bunnery/nest/jobs` does the
  mounting.

### The executor's side: `dialWebSocket`

`dialWebSocket(executor, options)`, from `@bunnery/jobs/remote/serve`, dials
the worker and keeps the executor's sessions there. Each session's `hello`
carries what the executor runs and its capacity, signed with its secret; the
worker answers `welcome` and sends attempts down the socket.

```ts
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";

const executor = createRemoteExecutor({
  secret: process.env.MEDIA_EXECUTOR_SECRET!,
  name: "media-executor",
  handlers: { resize: async (job) => ({ resized: job.id }) },
});
const dialer = dialWebSocket(executor, {
  url: "wss://jobs.example.com/bun-jobs",
  healthPort: 8080,
});
process.on("SIGTERM", () => void dialer.stop());
```

| Option | Default | Meaning |
|---|---|---|
| `url` | required | The worker's address: `wss:`; `ws:` only to a loopback address; `ws+unix:///path`. |
| `name` | the executor's `name` | The name in each `hello`, which the worker checks against its `executors`. |
| `tls` | none | `{ ca?, serverName?, cert?, key? }` for `wss:`: a private CA or the worker's own certificate to trust, the name to check it against, and a client certificate for mutual TLS. |
| `headers` | none | Sent with every upgrade, for an access proxy on the way. The session is signed whatever they say; `sec-websocket-*`, `host`, `connection` and `upgrade` are the dialler's. |
| `sessions` | `1` | Sessions to keep open, each on its own socket, 1 to 64. The worker counts the executor's capacity once, however many. |
| `healthPort` | none | Serves `/healthz` and `/readyz`; `/readyz` is `200` only while a session is connected and the executor is ready. |
| `abandonAfterMs` | `60000` | How long a dropped session is held for a resume, 1000 to 3600000. Past it the session is given up and a new one opened, where the worker asks about its attempts. |

It returns `{ url, connected, sessions, stop(force?) }`.

- **A dropped socket is dialled again** from 500 ms, doubling to 30 s with
  jitter, and the session resumes where it stopped: nothing runs twice. The
  worker's own address (`advertise`, sent as `welcome.resumeAt`) is dialled
  first for a resume, then the shared `url`.
- **A refusal is not retried at once.** `4403` (`EXECUTOR_UNKNOWN`, or
  `ISOLATION_REQUIRED` from a gateway queue with `requireIsolation`), `4401`
  (the key or the clock) and the protocol's other refusals are a `warn`
  naming the code, and the next dial comes 30 s later.
- **`stop()` drains**, as `executor.drain()` does: no new attempt, the
  running ones finish and are delivered, then each socket closes.
  `stop(true)` cuts them at once; the worker holds the sessions for its
  resume window, then asks about their attempts on the executor's next
  session. A drained executor opens no new session, so dial a fresh one.

## What each failure looks like

| What happened | What the worker does |
|---|---|
| The key differs (or the clocks are 300 seconds apart) | The upgrade is refused `401`. The worker asks the same upgrade again with `fetch` to read the code, opens its breaker at the first refusal and names it (`SIGNATURE_INVALID`, `SIGNATURE_TIMESTAMP`), and the jobs wait in their claims, unfailed, until it answers again. |
| The executor is unreachable | Five failures to connect in a row open the breaker; the jobs wait in their claims. |
| A job is larger than `maxMessageBytes` | The worker refuses it before sending it (`TOO_LARGE`): the job fails without retries, and the session carries on. |
| The socket drops | The session is resumed on a new socket within `heartbeat.resumeWindowMs`; nothing runs twice. |
| The new socket reaches another executor, or one that restarted | The executor answers with a new session; the worker asks `status` about the old one's attempts, settles those the executor's store knows, and runs the rest again as a new attempt. The session counts `lost`. |
| A frame kills every socket it is sent on | The resumes back off, all inside the same window, and then the session is lost, as above. |
| The executor drains (`server.stop()`) | It finishes the attempts in flight, then closes each socket with `4503`. |

The example `remote-websocket-failures.ts`, in the package's examples,
runs three of them: a wrong key, an oversize job, and a resume that reaches
another executor.
