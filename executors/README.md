# Reference remote executors

Small remote executors for @bunnery/jobs in languages other than
TypeScript, one folder each. Each one speaks the remote-worker protocol,
version 1, over HTTP (`http`, and `http-stream` where it fits), and some
over the `tcp` binding as well: one session of binary frames over TCP, TLS
or a Unix socket. The protocol
is in [`packages/jobs/docs/remote/PROTOCOL.md`](../packages/jobs/docs/remote/PROTOCOL.md).
Each is held to the same black-box conformance checks as the TypeScript
executor.

They are references to read and to copy from, not packages: nothing here is
published, and none of them takes a third-party dependency. Each folder's
README is its guide: how to build and run it, how its parts map onto the
protocol, and what to change to put your own handlers in it.

| Language | Folder | Needs | Bindings |
|---|---|---|---|
| C# | [`csharp/`](csharp/README.md) | The .NET 10 SDK, no NuGet package (checked with 10.0.405), or Docker (`mcr.microsoft.com/dotnet/sdk:10.0`) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| C++ | [`cpp/`](cpp/README.md) | A C++20 compiler and make (checked with GCC 15) | `http`, `http-stream`, `tcp` (loopback, Unix socket) |
| Go | [`go/`](go/README.md) | Go 1.22 or later (checked with 1.27), or Docker (`golang:1.27`) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| Java | [`java/`](java/README.md) | Java 17 or later (checked on OpenJDK 17) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| Kotlin | [`kotlin/`](kotlin/README.md) | Java 17 or later and `kotlinc` (checked with Kotlin 2.4.21), or Docker (`gradle:jdk17`) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| Node.js | [`node/`](node/README.md) | Node.js (checked on 24) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| PHP | [`php/`](php/README.md) | PHP 8.1 or later, its core alone, and `openssl` for `tcp` (checked with 8.5), or Docker (`php:8.5-cli`) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| Python | [`python/`](python/README.md) | Python 3.10 or later (checked on 3.14) | `http`, `http-stream`, `tcp` (TLS, Unix socket, loopback) |
| Ruby | [`ruby/`](ruby/README.md) | Ruby 3.0 or later, no gems (checked with 3.3), or Docker (`ruby:3.3`) | `http`, `http-stream`, `tcp` (TLS, Unix socket, sealed TCP) |
| Rust | [`rust/`](rust/README.md) | Rust and Cargo, no crates (checked on 1.95) | `http`, `http-stream`, `tcp` (loopback, Unix socket) |
| Swift | [`swift/`](swift/README.md) | Swift 5.9 or later on Linux, no packages (checked with 6.1.3), or Docker (`swift:6.1`) | `http`, `http-stream`, `tcp` (loopback, Unix socket) |

## The contract every reference keeps

Beyond the protocol, each reference keeps the same small contract, so one
set of checks can drive them all.

- **Configuration** comes from environment variables:

  | Variable | Default | What it sets |
  |---|---|---|
  | `EXECUTOR_SECRET` | (required) | The shared secret, at least 32 bytes; a comma list is a rotation list, the first signing |
  | `EXECUTOR_NAME` | the language | The handshake's `name` |
  | `EXECUTOR_HOST` | `127.0.0.1` | The address it listens on |
  | `EXECUTOR_PORT` | `0` | The port; `0` lets the system choose |
  | `EXECUTOR_PATH` | `/bun-jobs` | Where it is mounted |
  | `EXECUTOR_HEARTBEAT_MS` | `5000` | A stream's heartbeat interval |
  | `EXECUTOR_MAX_CONCURRENCY` | `64` | Attempts running at once |
  | `EXECUTOR_MAX_BATCH` | `1` | Jobs per invoke |
  | `EXECUTOR_MAX_DURATION_MS` | `300000` | The longest an attempt may run |
  | `EXECUTOR_MAX_BODY_BYTES` | `1048576` | The largest request body |
  | `EXECUTOR_DRAIN_GRACE_MS` | `30000` | How long a drain waits on SIGTERM |
  | `EXECUTOR_BINDING` | `http` | `tcp` starts the `tcp` binding's server, for a reference whose one command serves both |
  | `EXECUTOR_UNIX` | (unset) | Over `tcp`: a Unix socket's path to serve instead of a port |
  | `EXECUTOR_TLS_CERT`, `EXECUTOR_TLS_KEY` | (unset) | Over `tcp`: PEM files; set both to serve `tcp+tls://` |

- **Handlers**: `echo` (answers its data), `progress` (reports 50, logs
  `half way`, answers `{"done":true}`), `fail` (fails with its data's
  `message`), `fatal` (fails as `UnrecoverableJobError`) and `slow` (waits
  its data's `ms`, reporting progress every `everyMs` when given, and stops
  when cancelled), plus the protocol's `bun-jobs:canary`.
- **Standard output**: one JSON line when it listens,
  `{"listening":"http://127.0.0.1:41234/bun-jobs","pid":1234}`, and one each
  time a job starts, `{"ran":"echo","job":"j-1","attempt":1,"at":1790000000000}`.
  A `tcp` server's URL is `tcp://127.0.0.1:41235`, `tcp+tls://…` or
  `unix:///path`.
  Anything else goes to standard error.
- **SIGTERM** drains: no new attempts, `/readyz` answers `503 draining`, the
  running ones finish within the grace, then it exits 0. Over `tcp`, each
  session is sent `close` with `DRAINING` and `drain: true` first.
- **A `tcp` `hello`** that does not verify under a key gets no answer: the
  connection closes, and nothing is signed for it. One that verifies but is
  refused (outside the 300 s window, a nonce already seen, no version 1, or
  not a gateway's `hello`) is answered in the `welcome`'s place with a
  `close` naming `SIGNATURE_TIMESTAMP`, `REPLAYED`, `UNSUPPORTED_PROTOCOL`
  (with `supported: [1]`) or `VALIDATION`: at seq 0, with HANDSHAKE set,
  MAC'd with the `hello`'s nonce as its session id under the key that
  verified it, and never sealed. A `hello` with no usable nonce cannot be
  answered that way, so it too gets none. Every reference here sends the
  refusal.
- **`--self-test`** reads signing and frame inputs as JSON on standard input
  and prints what it computes, which the checks compare with the protocol's
  published vectors. A reference that serves `tcp` also builds and opens
  binary frames (`binary`, `binaryOpen`), that refusal among them, and
  derives a sealed session's keys (`sealKeys`).
- **`executor.json`** names its tools, its build commands and the command
  that starts it, and, for a toolchain that may not be installed, a
  `docker` form: its official image, and the same build and run inside it.
  A reference that serves `tcp` lists it in `bindings` and has a `tcp`
  member: the command that starts that server when it is another one
  (`run`, and `dockerRun` in the image), the `channels` it serves besides
  loopback (`unix`, `tcp+tls`), and whether it seals a plain session
  (`seal`).

## Running the checks

From the repository's root:

```bash
bun scripts/executors.ts --list            # each language, its tools, found or not
bun scripts/executors.ts                   # every language whose tools are found
bun scripts/executors.ts --only node       # one (repeatable, or a comma list)
bun scripts/executors.ts --require all     # a missing toolchain fails instead of skipping
```

A language whose tool is not on `PATH` runs in the image its
`executor.json` names under `docker`, when it has one and `docker` is on
`PATH`: the folder is mounted at `/work`, the network is the host's, and its
caches go to `_scratch/bunnery/executors-cache/<lang>` beside the checkout.
Otherwise it prints `SKIP <lang>: <tool> not found and no docker` (or
`… not found`, for a language with no image).
In `packages/jobs`, `BUN_JOBS_TEST_EXECUTORS=node bun test
__tests__/remote/remote-polyglot.test.ts` runs the same checks directly.

Builds write in place (`target/`, `build/`, `bin/`), each ignored by this
folder's `.gitignore`.
