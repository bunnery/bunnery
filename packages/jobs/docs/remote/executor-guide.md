# The executor guide

A remote executor runs a remote worker's jobs. `createRemoteExecutor()`, from
`@bunnery/jobs/remote`, is one as a plain fetch handler,
`(request: Request) => Promise<Response>`: it verifies every request, runs
each job with the handler for its name, signs every answer, and remembers
what it answered so a redelivered attempt is answered rather than run again.
It imports no Bun, Node or driver module, so it runs on Bun, Node, Deno and
in a V8 isolate.

This guide covers writing its handlers, serving it, what it keeps, and
testing it.
Choosing how the worker reaches it is [Choosing a binding](transports.md);
watching it is [Health](health.md). An executor in another language is
[one of the reference executors](https://github.com/bunnery/bunnery/tree/develop/executors#readme)
(C#, C++, Go, Java, Kotlin, Node.js, PHP, Python, Ruby, Rust, Swift) with your handlers put in it.

## 1. Handlers

A handler runs one job: it returns the result (any JSON), or throws.

<!-- excerpt: examples/jobs/09-integrations/remote-serve.ts -->
<!-- eslint-skip -->
```ts
const executor = createRemoteExecutor({
  secret,
  name: "thumbnails",
  handlers: { thumbnail: async (job) => ({ size: (job.data as number) * 2 }) },
});
```

- **`secret`** is the key both sides sign with, at least 32 bytes. A list
  signs with the first and accepts any, so a key is rotated by putting the
  new one first on both sides, then removing the old one.
- **`name`** is how the worker's record and the Workers page call it.
- **`handlers`** maps job names to handlers. A job of a name with no handler
  fails with `HandlerNotFoundError`, unretried; the worker learns the names
  from the executor's handshake and does not send others.

A handler receives the job and a context:

```ts
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { UnrecoverableJobError } from "@bunnery/jobs";

declare function render(
  url: string,
  options: { signal: AbortSignal },
): Promise<{ bytes: number }>;
declare const storage: { putOnce(key: string, value: unknown): Promise<void> };

export const executor = createRemoteExecutor({
  secret: process.env.BUN_JOBS_SECRET!,
  handlers: {
    render: async (job, ctx) => {
      const { url } = job.data as { url: string };
      if (!url.startsWith("https://")) {
        throw new UnrecoverableJobError("only https URLs are rendered");
      }
      await job.log(`rendering ${url} (delivery ${ctx.delivery})`);
      await job.updateProgress(10);
      const result = await render(url, { signal: ctx.signal });
      // Keyed by the attempt, so a redelivery writes the same thing once.
      await storage.putOnce(job.idempotencyKey, result);
      return result;
    },
  },
});
```

- **`ctx.signal`** aborts when the attempt's time runs out (the executor's
  `maxDurationMs`, the job's timeout or the worker's deadline, whichever is
  first) or the worker cancels it. The outcome is answered at that moment
  either way, and what the handler returns later is discarded, so long work
  checks it.
- **`job.log()`** and **`job.updateProgress()`** reach the job on the worker:
  as they happen over `http-stream`, with the outcome over `http`.
- **A thrown error** fails the attempt, and the job retries as its
  `attempts` say; an `UnrecoverableJobError` (matched by name, so one from
  another copy of the package counts) ends it. On the wire that is the
  outcome's `status`, which alone decides: `failed` is retried and
  `failed-fatal` is not, whatever the error's name, so an executor in
  another language sends `failed-fatal` to end a job.
- **Handlers must be idempotent.** An attempt can be delivered again
  (`ctx.delivery` above `1`) when the worker did not hear an answer. The
  executor answers a redelivery from its store when it kept the outcome, but
  an executor that lost its record runs the job again, so a handler that
  writes somewhere durable keys the write by `job.idempotencyKey`, the same
  on every delivery of one attempt.

Its limits are options: `maxConcurrency` (64 attempts at once; a job with no
free slot is turned away `BUSY` and the worker waits),
`maxDurationMs` (5 minutes), `maxBodyBytes` (1 MiB, above it `413`) and
`maxBatch` (1 job per invoke).

## 2. Serving it

On Bun, `serveHttp()` from `@bunnery/jobs/remote/serve` serves it. It turns
Bun's idle timer off for the executor's requests, since a long job is a
silent request until its answer, and answers `/healthz` and `/readyz` at the
server's root as well as under its path:

<!-- excerpt: examples/jobs/09-integrations/remote-serve.ts -->
<!-- eslint-skip -->
```ts
const server = serveHttp(executor, {
  port: 0,
  hostname: "127.0.0.1",
  path: "/bun-jobs",
});
```

The worker's `url` names that path (`server.url`). `serveHttp()` also takes
`tls: { cert, key, ca? }`: with `ca` it requires mutual TLS, so a worker
must also show a client certificate that CA signed (the worker's `tls.cert`
and `tls.key`). `server.stop()` lets requests in flight finish;
`stop(true)` also cuts open streams, whose workers ask for them again.

`serveTcp()`, from the same entry, serves it over TCP, TLS or a Unix
socket instead, for a worker whose `url` is `tcp+tls:`, `tcp:` or `unix:`
([the `tcp` binding](transports/tcp.md)):

<!-- excerpt: examples/jobs/09-integrations/remote-worker-tcp.ts -->
<!-- eslint-skip -->
```ts
const server = serveTcp(executor, {
  port: 0,
  hostname: "127.0.0.1",
  healthPort: 0,
});
```

It listens on `port`, else the `PORT` variable, else 7443, or on `unix`, a
socket path; `tls: { cert, key, ca? }` works as for `serveHttp()`, and
`healthPort` answers `/healthz` and `/readyz` over HTTP for a load
balancer. `server.stop()` tells each session it is draining before closing
it. It answers a `hello` it verified but refuses (a clock more than five
minutes off, a replayed nonce, no version in common) with a signed refusal
in the `welcome`'s place, which names the code to the worker, and signs
nothing for a `hello` it cannot verify ([What it does not
do](transports/tcp.md#what-it-does-not-do)). An executor written in another
language does the same: its binary frame has to carry that refusal, which
[Appendix V](PROTOCOL.md#appendix-v-test-vectors) has a vector for.

Anywhere else, hand it the request **unread**: the signature covers the
exact bytes sent, so the executor reads the body itself.

- **`Bun.serve`** directly: `Bun.serve({ port: 8080, idleTimeout: 255,
  fetch: executor })`. 255 seconds is Bun's longest idle timeout; a job
  longer than that over `http` needs `serveHttp()`.
- **A platform's fetch handler** (a function platform, a V8 isolate):
  `export default { fetch: executor }`, or its equivalent.
- **A platform that does not hand you a `Request`**: a runtime adapter
  turns its invocation into one. `createCloudflareHandler()` from
  `@bunnery/jobs/adapters/cloudflare` makes a module Worker, reading options
  from its `env`; `createLambdaHandler()` from
  `@bunnery/jobs/adapters/lambda` an AWS Lambda handler behind a function
  URL, which answers whole, since Lambda buffers its responses;
  `createAzureHandler()` from `@bunnery/jobs/adapters/azure` an Azure
  Functions HTTP trigger, which the app registers with `app.http()`. For another
  platform, `defineRuntimeAdapter()` writes one: see the package README's
  [runtime adapters](../../README.md#on-a-serverless-platform-runtime-adapters).
- **Behind a @bunnery/common adapter**, with body parsing off:
  `new BunHttpAdapter(0, { request: { parseBody: false } })` and a route
  that passes `req.request` to the executor.

A host in front of it sets the effective size cap, since its own limit
applies before `maxBodyBytes`, and must not decode a `content-encoding`. A
request whose body something already read is answered `500 INTERNAL`,
naming the cause. A proxy in front of a streaming executor must not buffer
`text/event-stream` (see [`http-stream`](transports/http-stream.md)).

### Over WebSockets

`serveWebSocket()`, from the same entry, serves the executor's sessions
instead: one per socket, for workers with a `wss:` url or `wsExecute()`.

<!-- excerpt: examples/jobs/09-integrations/remote-worker-websocket.ts -->
<!-- eslint-skip -->
```ts
const server = serveWebSocket(executor, {
  port,
  hostname: "127.0.0.1",
  path: "/bun-jobs",
});
```

It checks each upgrade's signature with the executor's keys before the
socket opens (`401` otherwise), answers `/healthz` and `/readyz` on the same
server, and closes each socket with the code of its ending (`4503` when it
drains, `4409` when a resume elsewhere took the session over). `unix:
"/run/media.sock"` listens on a Unix socket for a worker on the same
machine (`ws+unix:///run/media.sock`). `server.stop()` drains first;
`stop(true)` cuts every socket, and the workers resume their sessions on a
server holding the same executor, or ask `status`. Sessions live in the
executor's memory, so several instances behind one url need a sticky route
for a resume to land on the one that holds the session. See
[the `ws` binding](transports/websocket.md).

### Over SSE sessions

The fetch handler itself serves sessions over plain HTTP/1.1, for workers
with `binding: "sse"`: `POST ?session=open` answered with an event stream
of the executor's frames, and the worker's frames in signed
`POST ?session=<sid>` requests. Nothing is configured; the handshake
advertises `sse-session`. The sessions live in the process's memory, so
the binding needs one instance, or routing that keeps every request of a
session on one: a request reaching another is answered `409
SESSION_ELSEWHERE`, and the worker falls back to `http-stream`. A proxy
in front must not buffer `text/event-stream`. See
[the `sse` binding](transports/sse.md).

## 3. What it keeps

The executor remembers three things, each in memory and per instance unless
you give it a store:

- **Outcomes and fences** (`store`): each attempt's answer, for
  `idempotencyTtl` (10 minutes), so a redelivered attempt is answered from
  it; and each job's newest claim, so an attempt from an older claim is
  turned away `STALE_FENCE`. The in-memory store is sized for every record
  written in one `idempotencyTtl` at one attempt per slot per second
  (115,200 records with the defaults), warns through `onLog` when it evicts
  early, and is **lost on a restart**.
- **Seen signatures** (`nonces`): every signed request, for its signature's
  window, so a replay is refused.
- **Streams' frames**: a minute after each stream ends (up to 1 MiB each,
  1,024 streams), for a worker whose connection dropped. Always in memory.

**Behind a load balancer, give every instance the same `store` and
`nonces`.** The worker's questions about an attempt can reach another
instance than the one running it, and one that never saw the attempt says it
does not know it, so the job runs again. A store is three functions over
JSON records; one over a key-value service reads then writes, which loses
only exactness between two instances racing on one job, never a settled
job:

```ts
import {
  createRemoteExecutor,
  type RemoteExecutorRecord,
  type RemoteExecutorStore,
  type RemoteNonceStore,
} from "@bunnery/jobs/remote";

/** A key-value service with expiring keys: a KV namespace, Redis, … */
declare const kv: {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options: { expiresAt: number }): Promise<void>;
  /** Writes only when the key is absent; answers whether it wrote. */
  putIfAbsent(key: string, value: string, options: { expiresAt: number }): Promise<boolean>;
};

const read = async (key: string): Promise<RemoteExecutorRecord | undefined> => {
  const text = await kv.get(`exec:${key}`);
  return text === null ? undefined : (JSON.parse(text) as RemoteExecutorRecord);
};

const store: RemoteExecutorStore = {
  get: async (key) => await read(key),
  set: async (key, record, expiresAt) =>
    await kv.put(`exec:${key}`, JSON.stringify(record), { expiresAt }),
  update: async (key, change) => {
    const before = await read(key);
    const next = change(before);
    if (next !== null) {
      await kv.put(`exec:${key}`, JSON.stringify(next.record), { expiresAt: next.expiresAt });
    }
    return before;
  },
};

const nonces: RemoteNonceStore = {
  remember: async (nonce, expiresAt) =>
    await kv.putIfAbsent(`nonce:${nonce}`, "1", { expiresAt }),
};

export const executor = createRemoteExecutor({
  secret: process.env.BUN_JOBS_SECRET!,
  store,
  nonces,
  handlers: { resize: async (job) => ({ resized: job.id }) },
});
```

A nonce store must be atomic per nonce: two calls with one nonce may not
both answer `true`.

**Stopping cleanly.** `executor.drain({ graceMs })` is the shutdown: from the
call on, a new attempt is answered `DRAINING`, which its worker leaves
waiting in its claim with no failure counted (another instance behind the
same address takes it), `/readyz` answers `503 draining`, and once what runs
has finished (at most `graceMs`, 30 seconds by default) every session is
closed. Call it from the platform's stop signal, then stop the server:

```ts
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const executor = createRemoteExecutor({
  secret: process.env.BUN_JOBS_SECRET!,
  handlers: { resize: async (job) => ({ resized: job.id }) },
});
const server = serveHttp(executor);

process.on("SIGTERM", async () => {
  await executor.drain({ graceMs: 20_000 });
  await server.stop();
});
```

Every option, the session form (`executor.acceptSession()`) and the
container target are in the package README's
[Remote executors](../../README.md#remote-executors-createremoteexecutor).

## 4. Testing it

`conformRemoteExecutor()`, from `@bunnery/jobs/remote/testing` (Bun only),
drives an executor in any language through the protocol's rules and lists
which it keeps, each under a stable id. It needs the executor's URL, its
secret and one job name whose handler answers its `data` unchanged:

```ts
import { assertConformance, conformRemoteExecutor } from "@bunnery/jobs/remote/testing";

const report = await conformRemoteExecutor({
  url: "http://127.0.0.1:8080/jobs",
  secret: process.env.BUN_JOBS_SECRET!,
  echoName: "echo",
});
console.log(report.toMarkdown());
assertConformance(report); // throws on a failed `must` check
```

The same checks run from a shell, with the secret in `BUN_JOBS_SECRET` (or
a file named by `--secret-file`), never on the command line:

```sh
bunx bunnery-jobs conform http://127.0.0.1:8080/jobs --echo echo
```

It exits `0` when the executor conforms, `1` when it does not, and `2` for
a usage error.

Those are the wire checks. Three more tiers turn on with an option each:
`handlers` (job names for the progress, fail, fatal and slow handlers of
the executors' contract: progress and logs, failures, timeouts, joins,
running status, cancel and live streams), `process` (the executor's
process and a way to start another with `EXECUTOR_*` settings: rotation,
capacity, drain on SIGTERM and a frozen executor) and `e2e` (a real remote
worker in front of it). Without the option, the report lists the tier's
checks as skipped and names the option. The reference executors in other
languages pass the wire, handlers and process tiers; the TypeScript
executor passes all four. The same entry has `spawnExecutor()`, which starts an
executor in any language as a process and can freeze, thaw, stop and kill
it, and proxies that buffer, intercept or cut its traffic: see the package
README's [Testing an executor](../../README.md#testing-an-executor-remotetesting).
