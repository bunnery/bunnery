# What the remote-worker protocol does not do

Version 1 of the protocol ([`PROTOCOL.md`](PROTOCOL.md)) makes one promise
above all: an attempt is settled only from an authentic answer, and an
attempt whose answer is lost is asked about or sent again, never guessed.
This page lists what it does not promise, by binding, so you can choose one
knowing what it leaves to you.

## Everywhere

- **No exactly-once execution.** A job runs at least once. An executor that
  keeps its records answers a redelivered attempt without running it again,
  but a record lost (an executor restarted with an in-memory store, a
  redelivery that reaches another instance, `idempotencyTtl: 0`) means the
  attempt runs again. Key a handler's durable writes by its
  `idempotencyKey`.
- **No pull.** The worker sends attempts to the executor; an executor
  cannot ask for work. An executor that must sit behind a firewall dials
  out to a worker that listens (the target's `listen`), and the worker
  still pushes the attempts down the session the executor opened.
- **No confidentiality of its own over HTTP.** Every HTTP message is
  signed, not encrypted: anyone on the path reads the jobs' data and
  results. Use TLS (HTTPS, or mutual TLS where the caller should be known
  too). The `tcp` binding seals its frames itself on plain TCP across a
  network.
- **One shared secret per executor.** Anyone holding it can send jobs and
  sign answers. There are no per-worker keys and no scopes; rotate with a
  rotation list.
- **Clocks must agree within 5 minutes.** A signature more than 300 seconds
  from the receiver's clock, either way, is refused, so a machine whose
  clock drifts that far can neither send nor answer.
- **Replays are refused per instance.** An executor remembers the
  signatures it accepted in its own memory unless it is given a shared
  store, so the same request sent to two instances runs on both (the
  idempotency record still stops the second run when it is shared).
- **A job's own time is the gateway's.** The executor aborts an attempt at
  the smallest of its `maxDurationMs`, the job's `timeoutMs` and the
  invoke's `deadlineAt`. A platform limit lower than those still kills the
  process first, and the worker learns of it as a lost answer.

## `http`

- **Nothing arrives during an attempt.** Progress and logs come only with
  the outcome, at the end.
- **A hung executor is seen only at the job's time limit.** A process that
  stops answering (stopped, hung, or behind a path that keeps the
  connection open) holds the attempt until its `timeout` ends it, or the
  executor's `maxDurationMs` (5 minutes by default) when the job has none.
  Give remote jobs a `timeout`, or use `http-stream`.
- **Every idle timeout on the way must outlast the job.** An `http`
  attempt is one silent request until its answer. A proxy or load
  balancer that cuts idle connections sooner cuts the answer; the worker
  then asks `status`, and the attempt is answered from the executor's
  record, or sent again.

## `http-stream`

- **A buffering proxy turns the stream into one late answer.** The worker
  checks the path with a canary and falls back to unary answers when it
  buffers, so the stream's benefits (live progress, heartbeats, early
  detection of a hung executor) are lost on that path. Over a buffering
  path forced to stream (`binding: "http-stream"`), liveness is not
  enforced, so a job longer than the liveness timeout is not cut for its
  silence.
- **Re-attachment is per instance and short-lived.** A cut stream can be
  asked for again only from the instance that ran it, and only while it
  holds the frames (a minute after it ends, at most 1 MiB of frames, in the
  reference executor). After that, the worker asks `status`.
- **One way.** The worker sends nothing on a stream once it is open; a
  cancel or a status question is a separate request.

## Sessions

- **A session resumes only within its window.** A dropped one is resumed
  for `heartbeat.resumeWindowMs` (30 s by default) on the worker's side and
  `resultRetentionMs` (10 minutes) on the executor's, and only over a
  provider whose channel is `resumable`. After that, or when the executor
  restarted, its attempts are asked about with `status` on a new session;
  an attempt whose executor no longer remembers it is sent again.
- **The executor's sessions live in its memory.** A resume reaches only the
  instance that served the session: behind a load balancer, a provider
  declares its channel resumable only when its route is sticky.
- **Run messages need a session.** A runner's `send()` and a run's
  `message`s travel only over a session; over `http` and `http-stream` they
  are not delivered.

## `tcp`

- **A wrong secret has no reason on the wire.** A refused `hello` the
  executor verified (a clock more than five minutes off, a replayed nonce,
  no version in common) reaches the worker as a signed refusal naming it.
  One it could not verify gets no answer, since the executor signs nothing
  for a stranger, so the worker logs a session closed before its
  `welcome`. The executor's log names the cause.
- **A resume needs the same executor.** A dropped connection is resumed on
  a new one to the same address. Behind several executors without a sticky
  route, the new connection may reach another, which answers with a new
  session, and the attempts settle through `status`.
- **One connection, one stream.** Every attempt between a worker and an
  executor shares it, so on a lossy network one lost packet holds every
  attempt's frames behind it until TCP resends it.
- **A full queue ends the connection.** A side whose peer reads slower than
  it sends, past `maxBufferedBytes` (4 MiB), ends the connection rather than
  queue without bound; the session then resumes on a new one.
- **Sealing is not TLS.** A sealed session hides and protects the frames,
  under keys from the shared secret; it does not authenticate the
  executor's address or give each worker its own key. Use `tcp+tls:` with a
  pinned CA, or mutual TLS, where that matters.
- **No proxy speaks it.** Put it behind a TCP (layer 4) load balancer or
  none; an HTTP one cannot carry it.

## `sse`

- **One executor instance.** The executor's sessions are held in its
  process's memory, by session id. A request of a session that reaches
  another instance is answered `409 SESSION_ELSEWHERE`, and the worker
  ends its sessions, settles their attempts through `status` and uses
  `http-stream` from then on, until it restarts. Sticky routing only helps
  when it is guaranteed for every request, not best effort.
- **Never chosen for you.** The worker uses it only with `binding: "sse"`,
  whatever the executor advertises, since nothing tells a worker in
  advance whether the executor's host has one instance.
- **A request per batch of the worker's frames.** Its invokes and
  acknowledgements go as signed `POST`s, one at a time per session; what
  the worker sends meanwhile waits for the next. On a fast path with many
  tiny attempts a WebSocket costs less.
- **A buffering path cannot carry it.** The session opens with the
  executor's `welcome` on the stream; a host that holds streamed answers
  back holds that too, and no session opens.

## HTTP/2 and HTTP/3 (`httpVersion`)

- **Experimental**, as Bun marks its HTTP/2 and HTTP/3 clients and servers.
- **HTTP/2 needs TLS from the worker.** Bun's `fetch` does not speak HTTP/2
  in clear, so `httpVersion: "2"` needs an `https:` url. An executor may
  serve h2c (`serveHttp({ http2: true })` without `tls`), for an h2c front
  end only.
- **HTTP/3 with the target's `tls` needs Bun 1.5.0 or later on the
  worker.** Earlier Buns' `fetch` refuse a private CA or a server name over
  HTTP/3. Without `tls` any Bun sends it, but on Bun 1.4.x that was tested
  only with a private certificate the process trusted
  (`NODE_EXTRA_CA_CERTS`), never against a publicly trusted certificate.
  HTTP/3 also needs an executor that serves it
  (`serveHttp({ http3: true, tls })`) and a path that carries UDP to the
  executor's port.
- **Not for sessions.** `httpVersion` applies to `http` and `http-stream`
  only; `sse`, the WebSocket and the TCP bindings run as before.
- **Measured on loopback only.** Concurrent invokes shared one connection,
  and an `http-stream` answer streamed, over HTTP/2 and HTTP/3; no real
  network or load balancer was in the way.

## `udp` (experimental)

- **Experimental, and tested on loopback only.** Loss, repeats,
  reordering, a NAT rebinding and a stateless reset were measured through
  a misbehaving proxy on one machine; no real network, NAT or load
  balancer was in the way.
- **Its secure channel is this protocol's own, not DTLS**: the binary
  frame's MAC and AES-256-GCM sealing, every frame after the handshake
  sealed, loopback included. It wants review before it carries anything
  that matters.
- **No forward secrecy.** The session keys come from the shared secret
  and the two nonces: whoever later learns the secret can read a recorded
  session.
- **No path-MTU discovery.** Datagrams stay at `maxDatagramBytes` (1,200
  by default, at most 1,452), so a larger message is cut into fragments
  and a path that carries less loses every datagram.
- **The session's own reliability**: retransmission after a timeout of
  200 ms to 10 s, a window of at most 256 fragments, no congestion control
  beyond halving the window on a timeout. A message is at most 256 KiB
  (64 KiB by default on the worker).
- **`heartbeat.keepaliveMs` at most 25 s**, refused above: NATs forget a
  UDP flow after about 30 s.
- **Health over TCP.** `serveUdp` needs a `healthPort`: a platform's
  health check cannot reach a UDP executor.
- **One executor instance per address.** Another instance holding the
  secret answers a session it does not hold with a stateless reset, and
  the worker opens a new session there, but the session's attempts are
  then asked about, not carried on.
- **Executors that dial in (`udp-reverse`) carry their handshake in one
  datagram.** The executor's `hello` holds its handler names, features and
  capacity, and must fit the padded 1,200-byte datagram: about 1,120
  bytes of JSON. An executor with more is refused at each dial (its log
  says how large its `hello` is); split its handlers, or use
  `tcp-reverse`. The rest is as above: experimental, loopback-tested, one
  worker instance per address for a resume.

## Not specified yet

Brokered transports are not part of version 1. The `udp` binding is,
experimental ([`PROTOCOL.md` Appendix E](PROTOCOL.md#appendix-e-the-udp-binding-experimental)). HTTP/2 and HTTP/3
under the HTTP bindings are ([`PROTOCOL.md` Appendix F](PROTOCOL.md#appendix-f-http2-and-http3)),
and an informative `.proto` of the messages is
[Appendix G](PROTOCOL.md#appendix-g-an-informative-proto-of-the-messages). The WebSocket bindings (`ws`:
`wsExecute` and `serveWebSocket`; `ws-reverse`: a worker's `listen` or
`wsListen`, and `dialWebSocket` on the executor), the TCP bindings (`tcp`:
`tcpExecute` and `serveTcp`, over TCP, TLS or a Unix socket; `tcp-reverse`:
a worker's `listen` or `tcpListen`, the executors dialling in to it) and
the SSE session binding (`sse`: `binding: "sse"`, served by
`createRemoteExecutor()` itself) and the UDP bindings (`udp`: `udpExecute`
and `serveUdp`; `udp-reverse`: a worker's `listen` or `udpListen`, and
`dialUdp` on the executor; both experimental) are, and a session over a channel you open
yourself works as well.

- **WebSockets over HTTP/2 or HTTP/3 are not carried**: Bun serves and dials
  them over HTTP/1.1 only, so a path in front that speaks only HTTP/2 to the
  executor cannot carry the `ws` binding.
- **A dialling executor's resume needs the same worker.** Behind a shared
  address, a worker without `advertise` can be reached again only through
  the shared address, and a balancer that sends the redial elsewhere loses
  the session: the attempts settle through `status` on the next one.
- **A drained executor dials no new session.** `dialWebSocket`'s `stop()`
  drains the executor for good; dial a fresh executor to start again.
- **A resume needs the same executor.** Several instances behind one url
  resume a dropped socket only with a sticky route; otherwise the attempts
  settle through `status`.
