# Choosing a binding

A remote worker reaches its executor in one of three ways. The executor
runs the same handlers whichever it is; what changes is what the worker
sees while an attempt runs, and what the network between them must allow.

| | [`http`](transports/http.md) | [`http-stream`](transports/http-stream.md) | session ([`ws`](transports/websocket.md)) |
|---|---|---|---|
| One attempt is | one request, answered at its end | one request, answered with a stream of signed frames | frames on a channel shared by many attempts |
| Progress and logs | at the end, in the outcome | live, as the handler makes them | live |
| A job the executor never started | found once `heartbeat.acceptTimeoutMs` passes, if the executor keeps outcomes | found once `heartbeat.acceptTimeoutMs` passes | found the same way |
| A hung executor | found only at the job's `timeout` | found `heartbeat.livenessTimeoutMs` plus one keepalive after its last frame | found when the session hears nothing for `heartbeat.livenessTimeoutMs` |
| A cut connection | the attempt is asked about with `status`, when the executor keeps outcomes | the stream is asked for again, from the last frame | the session is resumed on a new channel when its provider declares it resumable; otherwise its attempts are asked about on a new session |
| Proxies and load balancers | any, if their idle timeouts outlast the longest job | ones that pass a stream through unbuffered; a buffering one is found and the worker falls back to `http` | ones that carry the channel (a WebSocket, a platform's duplex stream) |
| What you set | `binding: "http"` | nothing (the default when it works), or `binding: "http-stream"` | a provider whose execute facet declares `shape: "session"` |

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
- **A session** when attempts are many and short, where a request each
  costs more than the work, or when the platform's own channel is a
  WebSocket or a duplex stream. A `wss:` url (or `wsExecute`) gives one over
  a WebSocket, served by `serveWebSocket`; see
  [the `ws` binding](transports/websocket.md). For a platform's own channel, see
  [Writing a compute provider](../providers/author-guide.md#a-session-facet).

Whichever you choose, the outcome rules are the same: an attempt is
settled only from an answer whose signature verifies, and an answer that
was lost is asked about before anything is sent again. What none of them
does is in [Limitations](LIMITATIONS.md).
