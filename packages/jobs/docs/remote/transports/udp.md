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

See [the limitations](../LIMITATIONS.md#udp-experimental): no reverse
direction yet, no path-MTU discovery, no forward secrecy, and no
congestion control beyond halving the window on a timeout. The wire is
[`PROTOCOL.md` Appendix E](../PROTOCOL.md#appendix-e-the-udp-binding-experimental).
