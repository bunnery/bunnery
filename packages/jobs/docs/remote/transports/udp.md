# The `udp` binding (experimental)

A session over UDP datagrams (`udp://`). The worker sends every attempt,
and the executor its progress, logs and outcome, as binary frames, one per
datagram, each MAC'd, numbered and sealed. The session itself makes them
reliable and ordered: it acknowledges what arrives, sends again what is
lost, holds a window of fragments in flight, and cuts a large message into
fragments and joins them again.

**Experimental.** Tested on loopback only; its secure channel is this
package's own rather than DTLS and wants review; no path-MTU discovery;
no forward secrecy. Use `tcp+tls://` for anything that matters. The
executor's log says so once, on its first connection.

## Setting it up

The executor listens with `serveUdp()`, from `@bunnery/jobs/remote/serve`;
the worker names the URL:

```ts
import { BunJobs } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveUdp } from "@bunnery/jobs/remote/serve";

const secret = process.env.BUN_JOBS_SECRET!; // at least 32 bytes

// The executor: UDP on 7443, /healthz and /readyz over HTTP on 8080.
const server = await serveUdp(
  createRemoteExecutor({ secret, handlers: { resize: async (job) => ({ resized: job.id }) } }),
  { port: 7443, healthPort: 8080 },
);

// The worker.
const jobs = new BunJobs({ namespace: "app" });
jobs.remoteWorker("media", { url: "udp://media.internal:7443", secret });
```

`udpExecute({ url, maxDatagramBytes, maxMessageBytes, window })` from
`@bunnery/jobs/providers/udp` is the same connection as a provider, for a
pool or for `jobs.remoteWorker(name, { provider })`.

| `udpExecute` option | Default | What it does |
|---|---|---|
| `url` | required | `udp://host:port`; the port defaults to 7443 |
| `maxDatagramBytes` | `1200` | The largest datagram it sends, from 1,200 to 1,452. 1,200 crosses any path that carries IPv6 |
| `maxMessageBytes` | `65536` | The largest message once joined, from 1 KiB to 256 KiB; a larger job's data is refused before it is sent |
| `window` | `32` | The most fragments in flight before an acknowledgement, from 1 to 256 |

| `serveUdp` option | Default | What it does |
|---|---|---|
| `port` | `7443` | The UDP port; `0` lets the system choose, read back from `port` |
| `hostname` | `"0.0.0.0"` | The address to listen on |
| `healthPort` | required | A TCP port answering `/healthz` and `/readyz` over HTTP |
| `maxDatagramBytes` | `1200` | The largest datagram it sends; it accepts up to 1,452 whatever this is |
| `recvBufferBytes` | the system's | Sizes the socket's receive buffer, on `node:dgram`'s socket |

## Executors that dial in: `udp-reverse`

For an executor with no inbound path, turn it round: the worker listens on
`udp://`, and each executor dials it with `dialUdp()`, from
`@bunnery/jobs/remote/serve`. Each connection id the executor opens is one
session, in datagrams exactly as on `udp`.

```ts
import { BunJobs } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialUdp } from "@bunnery/jobs/remote/serve";

const secret = process.env.BUN_JOBS_SECRET!; // at least 32 bytes

// The worker listens; with executors, any other name is refused.
const jobs = new BunJobs({ namespace: "app" });
jobs.remoteWorker("media", {
  listen: { url: "udp://0.0.0.0:7443", executors: ["media-executor"] },
  secret,
});

// The executor dials out, from behind its NAT.
const dialer = await dialUdp(
  createRemoteExecutor({ secret, handlers: { resize: async (job) => ({ resized: job.id }) } }),
  { url: "udp://worker.internal:7443", name: "media-executor" },
);
process.on("SIGTERM", () => void dialer.stop());
```

`udpListen({ url, executors, maxDatagramBytes, maxMessageBytes, window })`
from `@bunnery/jobs/providers/udp` is the same listener as a provider,
naming its own address; a target takes it or its own `listen`, not both.
`listen.tls` is refused on `udp:`: the sessions are sealed with the secret.

| `dialUdp` option | Default | What it does |
|---|---|---|
| `url` | required | The worker's `udp://host:port`; the port defaults to 7443 |
| `name` | the executor's name | The name its `hello` carries, matched against the worker's `executors` |
| `sessions` | `1` | Sessions kept open, from 1 to 64, each on its own connection id |
| `healthPort` | none | A TCP port answering `/healthz` and `/readyz` (`200` while a session is connected) |
| `abandonAfterMs` | `60000` | How long a dropped session waits for a resume before a new one opens |
| `maxDatagramBytes` | `1200` | The largest datagram it sends, from 1,200 to 1,452 |
| `window` | `32` | The most fragments in flight before an acknowledgement, from 1 to 256 |
| `recvBufferBytes` | the system's | Sizes each connection's receive buffer, on `node:dgram`'s socket |

What changes with the direction:

- **The executor's `hello` is the padded datagram**, so its handshake
  document (handler names, features, capacity) must fit in 1,200 bytes:
  about 1,120 bytes of JSON. An executor with more is refused at each dial
  and logs `The hello is N bytes, and a datagram's hello carries at most
  1120`. Split its handlers over several executors, or use `tcp-reverse`.
- **The worker routes by connection id**: a NAT rebinding on the
  executor's side keeps the session, and a datagram for a connection id it
  does not hold (it restarted) is answered with a stateless reset under the
  worker's key, so the executor dials again at once and resumes.
- **A refusal is a signed frame** in the `welcome`'s place, for a `hello`
  that verified (an unlisted name, a stale clock): the executor logs its
  code and waits 30 s before dialling again.
- **The worker claims only what the connected executors have free**, as
  any listening worker does.

## What it does about the network

- **Loss and reordering**: each fragment is acknowledged, selectively for
  the 64 after the last one in order; one not acknowledged within the
  retransmission timeout (measured from round trips, 200 ms to 10 s) is
  sent again, up to 8 times, then the connection is given up and the
  session resumed on a new one.
- **Repeats**: every datagram has a packet number, and one seen before is
  dropped.
- **A NAT rebinding**: sessions are told apart by a connection id, not the
  address, so a worker whose address changes carries on.
- **An executor that restarted**: it answers a datagram it cannot place
  with a stateless reset, which only it (or another instance with the
  secret) can make, and the worker opens a new session at once instead of
  waiting out its retransmissions.
- **Forged sources**: the first datagram is padded to 1,200 bytes, and
  nothing answers more than it was sent, so the executor cannot be used to
  flood a third party.
- **NATs forgetting the flow**: a `udp` target's `heartbeat.keepaliveMs` is
  at most 25,000 (refused above), under the 30 s after which NATs forget a
  UDP flow.

Heartbeats, pings and progress go unsequenced: never sent again, the next
replaces a lost one.

## What it does not do

See [the limitations](../LIMITATIONS.md#udp-experimental): the
`udp-reverse` hello in one datagram, no path-MTU discovery, no forward secrecy, and no
congestion control beyond halving the window on a timeout. The wire is
[`PROTOCOL.md` Appendix E](../PROTOCOL.md#appendix-e-the-udp-binding-experimental).
