# The `tcp` binding

A session over a byte stream: TLS (`tcp+tls://`), plain TCP (`tcp://`) or
a Unix socket (`unix://`). The worker dials the executor once and keeps the
connection; every attempt, its progress, its logs and its outcome travel
on it as binary frames, each MAC'd and numbered. No HTTP is involved, so
nothing on the way needs to understand it, and an attempt costs a frame,
not a request.

## Setting it up

The executor listens with `serveTcp()`, from `@bunnery/jobs/remote/serve`;
the worker names the URL:

```ts
import { BunJobs } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveTcp } from "@bunnery/jobs/remote/serve";

const secret = process.env.BUN_JOBS_SECRET!; // at least 32 bytes

// The executor, on another machine: TLS on 7443.
const server = serveTcp(
  createRemoteExecutor({ secret, handlers: { resize: async (job) => ({ resized: job.id }) } }),
  {
    tls: { cert: Bun.file("executor.pem"), key: Bun.file("executor.key") },
    healthPort: 8080, // /healthz and /readyz over HTTP, for a load balancer
  },
);

// The worker.
const jobs = new BunJobs({ namespace: "app" });
jobs.remoteWorker("media", {
  url: "tcp+tls://media.internal:7443",
  secret,
  tls: { ca: await Bun.file("internal-ca.pem").text() },
});
```

`tcpExecute({ url, tls })` from `@bunnery/jobs/providers/tcp` is the same
connection as a provider, for a pool or for `jobs.remoteWorker(name, {
provider })`.

| URL | What it is | Sealed |
|---|---|---|
| `tcp+tls://host:port` | TLS, the certificate checked against the system's CAs or `tls.ca`, for `tls.serverName` (the host by default) | no: TLS protects it |
| `tcp://127.0.0.1:port`, `tcp://localhost:port`, `tcp://[::1]:port` | plain TCP on this machine | no |
| `tcp://host:port` to any other address | plain TCP across a network | yes, AES-GCM |
| `unix:///run/executor.sock` | a Unix socket; its file's permissions are its access control | no |

The port defaults to 7443. `serveTcp()` listens on `options.port`, then
the `PORT` variable, then 7443; `unix` takes a socket path instead (on
Linux, a name starting with `\0` is an abstract socket, which has no file).

## Sealing

Plain TCP to another machine carries the frames encrypted: each side
derives a key per direction from the secret and both sides' nonces, and
seals every frame after the handshake with AES-256-GCM. Both sides decide
it, in the signed `hello` and `welcome`, so nothing on the way can turn it
off: a worker that asked for sealing and is answered without it ends the
session. Over TLS, a Unix socket or loopback the frames are only MAC'd.

Sealing hides the jobs from the network and stops it changing them. It
does not prove which machine answered beyond the shared secret: where that
matters, use `tcp+tls://` with `tls.ca` pinned, and a client certificate
(`tls.cert` and `tls.key` on the worker, `tls.ca` on `serveTcp()`) when the
executor should know its caller.

## TLS

The worker offers the ALPN protocol `bun-jobs/1`, and refuses a server
that negotiates another. A TLS certificate that does not verify, or names
another host, is a misconfiguration: the breaker opens and the worker logs
why, rather than retrying it as a network fault. `serveTcp({ tls: { ca }
})` requires a client certificate signed by that CA.

## Liveness and a cut connection

The executor sends a `heartbeat` every few seconds, and the worker pings a
quiet session; a session silent for `heartbeat.livenessTimeoutMs` is
dropped.

A dropped connection is dialled again for `heartbeat.resumeWindowMs` (30
seconds by default), and the session resumed on the new one: each side
sends again what the other had not received, each frame under a new packet
number and sealed again when the session is sealed, so the attempts run
on, once, and the worker's record counts it `resumed`. A resumed session
keeps the seal it began with. That needs the new connection to reach **the
same executor**: one instance, or a sticky route in front of several. When
it reaches another, or the executor restarted, the executor answers with a
new session, and the worker asks each attempt it had sent about with
`status`, which settles it from the executor's record or sends it again.
Give the executors a shared `store` when there are several behind one
address.

TCP keep-alive is on at 10 seconds and Nagle's algorithm off, on both
sides. A load balancer that cannot speak the protocol checks the
executor's `healthPort`.

## Back-pressure

Each side reads frames only as fast as it handles them, and pauses the
socket while it is behind, so the kernel's buffers push back on the
sender. Each connection holds at most `maxBufferedBytes` (4 MiB) of frames
the kernel has not taken yet; a frame past that ends the connection
("the connection's outbound queue is full"), rather than queueing without
bound or leaving a hole in the session's numbering. The session then
resumes on a new connection, as after any drop. A frame is at most
`maxFrameBytes` (16 MiB); a larger length closes the connection.

## Stopping

`server.stop()` stops listening and tells each session it is draining
(`close` with `DRAINING`), so the worker sends its next attempts
elsewhere, then closes the connections once their frames are sent.
`stop(true)` closes them at once.

## Executors that dial in: `tcp-reverse`

An executor with no inbound path dials out to a worker that listens: a
target whose own `listen` is a `tcp+tls:` (with `tls`), `tcp:` or `unix:`
address, or one whose provider is `tcpListen({ url, tls })` from
`@bunnery/jobs/providers/tcp`, which names its own address (the README's
"Executors that dial in" has the options). A target takes one or the
other, not both. The executor dials with `dialTcp(executor, { url, name?,
tls?, sessions? })` from `@bunnery/jobs/remote/serve`, which keeps its
sessions open, redials a cut connection and resumes the session there. The
framing, the preface, ALPN `bun-jobs/1` and the signing are this binding's;
the executor sends `hello` and the worker answers `welcome`.

- **Sealing** is agreed the same way, the executor being the one that
  dials: it asks for a seal when the address it dials is not confidential,
  and the worker seals when asked, and always when it listens on plain TCP
  on an address that is not a loopback one (`0.0.0.0` included).
- **Refusals**: an executor whose `hello` verified and is refused (a name
  the target's `listen.executors` does not list, a clock off by more than
  five minutes, a replayed nonce) is sent a signed refusal naming the code,
  then the connection ends. One whose `hello` does not verify is sent
  nothing.
- **A cut connection**: the executor dials again and resumes its session
  within the worker's `heartbeat.resumeWindowMs`, under the seal it began
  with.

## What it does not do

- A wrong secret reaches the worker as a connection closed before the
  `welcome`: the worker logs "it closed the session before its welcome",
  and the executor's own log says why. The executor answers only a `hello`
  it verified with a signed refusal (a clock more than five minutes off, a
  replayed nonce, no version in common), which opens the worker's breaker
  at once and names the code; it signs nothing for a `hello` it cannot
  verify.
- One connection per worker and executor: a slow attempt's frames share it
  with the others' (head-of-line blocking on a lossy network).

The bytes on the wire are specified in [the protocol's Appendix
D](../PROTOCOL.md#appendix-d-the-tcp-binding), with test vectors for the
frame and the sealing in [Appendix V](../PROTOCOL.md#appendix-v-test-vectors).
