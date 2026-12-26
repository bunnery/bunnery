# Choosing a binding

A remote worker reaches its executor in one of five ways. The executor
runs the same handlers whichever it is; what changes is what the worker
sees while an attempt runs, and what the network between them must allow.

| | [`http`](transports/http.md) | [`http-stream`](transports/http-stream.md) | [`ws`](transports/websocket.md) | [`tcp`](transports/tcp.md) | [`sse`](transports/sse.md) | another session |
|---|---|---|---|---|---|---|
| One attempt is | one request, answered at its end | one request, answered with a stream of signed frames | frames on one WebSocket shared by many attempts | binary frames on one connection shared by many attempts | events on one stream shared by many attempts, the worker's frames in signed `POST`s | frames on a channel shared by many attempts |
| Progress and logs | at the end, in the outcome | live, as the handler makes them | live | live | live | live |
| A job the executor never started | found once `heartbeat.acceptTimeoutMs` passes, if the executor keeps outcomes | found once `heartbeat.acceptTimeoutMs` passes | found the same way | found the same way | found the same way | found the same way |
| A hung executor | found only at the job's `timeout` | found `heartbeat.livenessTimeoutMs` plus one keepalive after its last frame | found when the session hears nothing for `heartbeat.livenessTimeoutMs` | the same | the same | the same |
| A cut connection | the attempt is asked about with `status`, when the executor keeps outcomes | the stream is asked for again, from the last frame | the session is resumed on a new socket | the session is resumed on a new connection | the session is resumed on a new stream | the session is resumed on a new channel when its provider declares it resumable; otherwise its attempts are asked about on a new session |
| Proxies and load balancers | any, if their idle timeouts outlast the longest job | ones that pass a stream through unbuffered; a buffering one is found and the worker falls back to `http` | ones that carry WebSockets over HTTP/1.1 | a TCP (layer 4) one, or none; the executor's `healthPort` answers HTTP health checks | ones that pass a stream through unbuffered, to **one** executor instance; a request reaching another is answered `409` and the worker falls back to `http-stream` | ones that carry the channel (a platform's duplex stream) |
| On the wire | as safe as the HTTP under it: use HTTPS | the same | TLS (`wss:`), a Unix socket or loopback | TLS, a Unix socket, loopback, or sealed with AES-GCM across a network | as safe as the HTTP under it: use HTTPS | as safe as the channel |
| What you set | `binding: "http"` | nothing (the default when it works), or `binding: "http-stream"` | a `wss:` or `ws+unix:` url, or `wsExecute()` | a `tcp+tls:`, `tcp:` or `unix:` url, or `tcpExecute()` | `binding: "sse"` with an `https:` url | a provider whose execute facet declares `shape: "session"` |

## Choose this when

- **Leave `binding` unset** in nearly every case. The worker streams when
  the executor can and the path delivers frames as they are sent, checks
  that with a canary first, and falls back to one answer per attempt when
  something on the way buffers. Its record says which it uses
  (`remote.binding`).
- **`http`** when the path cannot stream at all and you know it (a
  platform's invoke API that returns one body), or when an executor is not
  this package's and answers only unary. Give every remote job a
  `timeout`: nothing else ends an attempt whose executor hangs.
- **`http-stream`** to insist on streaming: an executor that cannot stream
  is refused rather than used without it, and a buffering path is reported
  in a `warn` and its answers arrive whole.
- **`tcp`** when worker and executor are on one private network, one
  machine or one host's Unix socket, and an HTTP request per attempt costs
  more than the work: `serveTcp()` on the executor, a `tcp+tls:` (or
  `unix:`) url on the worker.
- **`sse`** when attempts are many and the path between carries HTTP/1.1
  streams but not WebSockets, to **one** long-lived executor instance:
  `binding: "sse"`. A request that reaches another instance makes the
  worker fall back to `http-stream` for good; see
  [the `sse` binding](transports/sse.md).
- **`udp`**, experimental, only to try it: a `udp:` url (or `udpExecute()`)
  and `serveUdp()`, whose session makes the datagrams reliable, survives
  a NAT rebinding and recovers at once from an executor restart. Tested on
  loopback only, with a secure channel of its own and no forward secrecy:
  see [the `udp` binding](transports/udp.md). Turned round
  (`udp-reverse`), the worker listens on a `udp:` address (or
  `udpListen()`) and the executors dial it with `dialUdp()`, when their
  handshake fits one datagram.
- **Another session** when attempts are many and short, where a request each
  costs more than the work, or when the platform's own channel is a
  WebSocket or a duplex stream. A `wss:` url (or `wsExecute`) gives one over
  a WebSocket, served by `serveWebSocket`; see
  [the `ws` binding](transports/websocket.md). For a platform's own channel, see
  [Writing a compute provider](../providers/author-guide.md#a-session-facet).

Whichever you choose, the outcome rules are the same: an attempt is
settled only from an answer whose signature verifies, and an answer that
was lost is asked about before anything is sent again. What none of them
does is in [Limitations](LIMITATIONS.md).
