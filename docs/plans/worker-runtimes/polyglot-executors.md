# Polyglot reference executors

A sub-plan of [`README.md`](README.md) (Phase 2) and
[`remote-transports.md`](remote-transports.md) (§1.3, §10, §11.3): remote
executors written in languages other than TypeScript, each a small,
dependency-light reference that speaks the remote-worker protocol
(`packages/jobs/docs/remote/PROTOCOL.md`) and passes the same conformance
run as the reference executor, `createRemoteExecutor()`.

## Status (2026-12-26)

**BUILDING.** Written on the worker-runtimes stack at 028b47d69 (Track A's
tip: 2a9a to 2a12, i5, i7, 1.5c-1, 1.5c-2). D1 to D9 are built and gated:
the hook, the checks, `scripts/executors.ts`, and the Node.js, Python, Java,
Rust and C++ references, each 56 of 56 on Bun 1.5.0 and 1.4.2, and the docs.
The six Docker languages (D10 to D15) follow. The parts' numbers below are
the order they were built in.

## Decisions already made (the user, 2026-12-26)

| # | Decision |
|---|---|
| D-1 | Reference executors in **Python, Rust, C#, Go, C++, Swift, Node.js** (plain Node, no Bun), **Java/Kotlin, PHP and Ruby**. |
| D-2 | **In-repo references, not published.** Publishing to crates.io, NuGet, PyPI, npm, Packagist, RubyGems, Maven Central or the Swift index is the user's later call. |
| D-3 | **Plain HTTP first** (2a's `http`, and `http-stream` where it fits), **then TCP** once 2c lands. |
| D-4 | The names: this file; a top-level **`executors/<lang>/`** (rust, node, csharp, go, cpp, swift, java, kotlin, php, ruby, python), outside the workspaces and not published; **`scripts/executors.ts`** with `--list`, `--only <lang>`, `--require <lang>`, where a missing toolchain prints `SKIP <lang>: <tool> not found` and fails only under `--require`. |
| D-6 | (Q-D1, the user, 2026-12-26) **Every missing toolchain runs in Docker, nothing is installed on the host.** Go, C#, Kotlin, Swift, PHP and Ruby run in their official images; node, python, java, rust and cpp stay on the host. `executor.json` gains a `docker` form, used when the host tool is missing and `docker` is present; the skip line becomes `SKIP <lang>: <tool> not found and no docker`. Pulling the images used is approved; each one's tag and size is recorded in §8. |
| D-7 | (Q-D2) The interface names as §3.3, §3.5 and §5.3 name them: the `EXECUTOR_*` variables, the stdout JSON lines, `--self-test`, `executor.json`, `BUN_JOBS_TEST_EXECUTORS`. |
| D-8 | (Q-D3, Q-D6) A README per language and one site page in the jobs section listing them all; Java and Kotlin are two folders. |
| D-9 | (Q-D4, Q-D5) `scripts/executors.ts` runs once per merge window and on PRs touching `executors/**`, `lib/remote/**` or `docs/remote/**`; each language's own linter is reported, not gating. |
| D-5 | Track C's Python standard-library TCP executor is a **test fixture** first (`packages/jobs/__tests__/fixtures/polyglot/python_tcp_executor.py`, `tcp+tls` and `unix`, HMAC only, since Python's standard library has no AES-GCM), folded into `executors/python/` later, beside the HTTP one. |

## 1. What this is, and what it is not

**What it is.** One worked executor per language that a team can copy into
its own service: a Go image service, a Rust inference server, a Python ML
worker, a PHP app's queue consumer. Each is the smallest program that is
*correct* by the protocol: it verifies before it parses, refuses replays,
fences stale claims, answers redeliveries from its record, signs every
answer, and passes the conformance run. Its handlers are the demonstration;
the author replaces them.

**What it is not.**

- **Not an SDK.** No package, no versioned API, no compatibility promise
  beyond the protocol's own. A reader copies the file; nothing imports it.
- **Not complete.** Sessions (§10), runs (§11, the `run` feature) and
  `resume` stay out: version 1's sessions travel over a WebSocket the caller
  opens, which needs a WebSocket server most of these standard libraries do
  not have, and a run's messages need a session. The `http` and
  `http-stream` bindings carry every job feature.
- **Not fast.** Correct first, and honest about its limits in its guide
  (an in-memory store lost on restart, one process). No speed comparison is
  run without the user's yes.

**Why it matters** (remote-transports.md §1.3): a pull worker needs a
bun-jobs driver (Lua scripts, SQL claim queries, MongoDB pipelines), which
exists only in TypeScript. A push executor needs HTTP, HMAC-SHA256 and JSON,
which every one of these languages has in, or close to, its standard
library. These references prove that `PROTOCOL.md` is enough to implement an
executor with no access to this repository, which is the claim the document
makes in its first paragraph.

## 2. What an executor must implement over HTTP

`PROTOCOL.md` is normative; this table is the checklist the references are
built and tested against, with where each rule is pinned.

| Item | PROTOCOL.md | Pinned by | In every reference |
|---|---|---|---|
| Routes: `GET <url>` handshake, `POST <url>` ops, `GET <url>/healthz`, `GET <url>/readyz` (also at the server's root), `HEAD` like `GET`, any other method `405` `UNSUPPORTED_OP` with `allow: GET, HEAD, POST` | Appendix A.1 | transcripts (§13), `openapi.json` paths | yes |
| Order of checks on a `POST`: protocol header, size, signature, JSON, `v`, schema, op | A.1 | `openapi.json` responses | yes |
| The signature: `bun-jobs-signature: t=<s>,v1=<hex>`, HMAC-SHA256 over `t "." "q"/"r" "." body`, or `t ".q." id` for a bodyless `GET`; parse rules (one `t` of 1 to 12 digits, one or more `v1` of 64 hex, other `name=` elements skipped, a bounded header) | §3.1 | Appendix V.1 | yes |
| Verifying: before parsing, over the raw bytes, constant-time, `SIGNATURE_MISSING`, `SIGNATURE_INVALID` (also a request MAC made as a response, and a body that is a bare id token), `SIGNATURE_TIMESTAMP` (300 s either way), `REPLAYED` (keyed on the MAC under the first key, held to `t` + window); refusals `401`, unsigned | §3.2 | V.1, transcript "Refused: signed with another key" | yes |
| A rotation list: the first key signs, any verifies | §3 | V.1 "A rotation list" | yes |
| Every answer to an authenticated request signed as a response, with `bun-jobs-id` echoed (when it matches `^[\w.:~-]{1,200}$`), `cache-control: no-store`, `bun-jobs-protocol: 1` | §3.2, A.1 | transcripts | yes |
| The handshake: the public document unsigned (or when the signature fails, `authenticated: false`); the full one signed, with `features`, `names`, `maxBodyBytes`, `sdk`, `runtime`, `secretHash` (hex SHA-256 of the first secret) | §4 | V.2, transcripts, `HandshakeEnvelope` schema | yes |
| Versions: `bun-jobs-protocol` other than `1` is `400` `UNSUPPORTED_PROTOCOL` with `supported: [1]`, unsigned; a body whose `v` is another number, the same, signed | §4.1 | transcript | yes |
| Size: `413` `TOO_LARGE` above `maxBodyBytes` (1 MiB), from `content-length` at once or while reading | A.1 | `openapi.json` | yes |
| `VALIDATION`: not UTF-8 JSON, or not the op's schema (`issues`), a job id twice in one invoke; `UNSUPPORTED_OP` for an op it does not take, a response's op included | §2, §9 | `openapi.json` `components.schemas` | yes; the schema checks are the members each op needs, not a JSON Schema validator (§3.4) |
| `invoke`: one outcome per job keyed by `job` and `attempt`; past `maxBatch` `rejected` `BUSY`; no free slot `rejected` `BUSY` with `retryAfterMs`; an unknown name `fail` `handler-not-found` (`HandlerNotFoundError`) | §5, §6 | transcripts, `RemoteOutcome` schemas | yes |
| Outcomes: `result` (`completed`, `result`, `fence`), `fail` (`failed`, `failed-fatal` for an `UnrecoverableJobError`, `error: { name, message, … }`), each with `durationMs`, the last `progress` and `logs` | §6 | schemas | yes |
| Time: abort at the smallest of `maxDurationMs` (300 s), `timeoutMs`, and `deadlineAt - now` read from the **worker's** clock; a timeout is `fail` `failed` with `error.name` `JobTimeoutError` | §5 | `remote-executor-limits.test.ts` cases | yes |
| Idempotency: record each outcome under `idempotencyKey` for 10 minutes and answer a redelivery from it without running; a delivery of an attempt running here waits for that run | §7.1 | transcript "The same attempt delivered again" | yes, in memory |
| Fencing: order two fences of one job by `claimedAt` (`<token>:<1–16 digits>`, split at the last colon) and refuse the older `STALE_FENCE`; two it cannot order are let through and never replace the stored one | §7.2 | `compareFences` cases | yes |
| `status`: `running`, `done` with the retained outcome (no `job`, `attempt`), or `unknown` | §8.2 | transcript | yes |
| `cancel`: abort each attempt named, answer `cancelled` per reference; the attempt still gets its `fail` | §8.1 | transcript | yes |
| `ping`/`pong` with `capacity { inFlight, max, accepting }`; `health`/`health-result` with `ok` and the author's `checks` | §8.3, §8.4 | transcript, `health.md` | yes |
| The canary, `bun-jobs:canary`: `data { nonce (≤ 128), steps? 0–10, stepMs? 0–1000 }` (defaults 3 and 100); `steps` progress values `round(step / steps × 100)` `stepMs` apart, one log line `canary <nonce>`, answers `{ nonce, checks }`; malformed data `failed-fatal`; never fenced or remembered | §8.4 | `canary.ts` (informative), `health.md` | yes |
| `/readyz`: `200 {"ready":true}`, or `503 {"ready":false,"reason"}` with `draining`, `busy` or `checks-failed`; `/healthz` `200 {"ok":true}` | A.1 | transcript "Readiness" | yes |
| Drain: on SIGTERM (or the platform's stop), new attempts `rejected` `DRAINING`, `/readyz` `503` `draining`, then exit once what runs has finished, at most a grace (30 s) | executor guide §3 | `remote-executor-hardening.test.ts` | yes |
| `http-stream` (`progress-stream`): on `accept: text/event-stream…`, `200` SSE (or NDJSON when preferred) with no signature header, `: open` first, then frames `BJ1 seq 0 mac json` MAC'd with `sid` the invoke's `id`, `dir` `e`: `accepted`, `progress` (`pseq`), `log` (`level`, `message`), `heartbeat` at least every 5 s (`running`, `capacity`), the outcome, `close` `COMPLETE`; `cache-control: no-cache, no-transform`, `x-accel-buffering: no` | Appendix B.1, B.2, §10.2 | V.3, transcript "A streamed invoke" | yes |
| `stream-resume`: `GET <url>?stream=<id>` with `last-event-id`, signed over `"BJ1-REATTACH" LF stream LF last LF id`, answered with the frames after `last`; `404` `ATTEMPT_UNKNOWN` when not held; a minute's retention, 1 MiB per stream | B.3 | V.1 "A re-attach", transcript | Node, Python, Go, C#, Rust; optional elsewhere (§7) |
| Sessions, `resume`, `run`, `message` | §10, §11 | V.3 | no (§1) |

What `PROTOCOL.md` and `openapi.json` do **not** pin, and the references
therefore copy from the TypeScript executor and say so in their guides: the
canary's step arithmetic and its log line; the `retryAfterMs` values (1000
for `BUSY` at capacity and `DUPLICATE_RUNNING`, 0 past `maxBatch` and for
`DRAINING`); `JobTimeoutError` as the timeout's error name; the 8 s cap on
a stream's heartbeat interval; the problem `title` strings (any text is
allowed; the references use the reference executor's so a transcript diff
stays readable). None of these is new wire: each is an existing string or
number the TypeScript executor already sends.

**One gap found while writing this:** `PROTOCOL.md` §5 does not name the
error a timeout fails with. A worker does not need it (it reads `status`),
so this stays informative, and the references use `JobTimeoutError`.

## 3. The shape every reference shares

### 3.1 One folder per language

```text
executors/
  README.md                the index: languages, toolchains, how to run each
  <lang>/
    README.md              the guide (§9)
    executor.json          the manifest scripts/executors.ts and the tests read (§5.2)
    <source>               one file where the language allows it, else a small module set
```

`executors/python/` holds the HTTP executor now and Track C's TCP one later
(D-5): `executors/python/http_executor.py` and, once folded in,
`executors/python/tcp_executor.py`, sharing a `bunjobs_protocol.py` for the
signing and the frame codec.

### 3.2 No third-party dependencies

Every reference builds offline from a clean checkout with only its
toolchain, so nothing is fetched and no lock file needs auditing. That costs
code where the standard library lacks a piece:

| Language | HTTP server | HMAC-SHA256, SHA-256 | JSON | Written by hand |
|---|---|---|---|---|
| Node.js 24 | `node:http` | `node:crypto` | `JSON` | nothing |
| Python 3.10+ | `http.server` (`ThreadingHTTPServer`) | `hmac`, `hashlib` | `json` | chunked writing |
| Go | `net/http` | `crypto/hmac`, `crypto/sha256` | `encoding/json` | nothing |
| C# (.NET 10) | ASP.NET Core minimal API (in the SDK's shared framework, no NuGet) | `System.Security.Cryptography` | `System.Text.Json` | nothing |
| Java 17+ | `com.sun.net.httpserver` | `javax.crypto.Mac`, `MessageDigest` | none | a small JSON reader and writer |
| Kotlin | the same JDK classes | the same | none | the same, in Kotlin |
| Rust (std) | none | none | none | HTTP/1.1, SHA-256, HMAC, JSON |
| C++20 (std) | none (POSIX sockets) | none | none | HTTP/1.1, SHA-256, HMAC, JSON |
| Swift | none on Linux (no `URLSession` server; NIO is a package) | none on Linux (CryptoKit is Apple's; swift-crypto is a package) | `Foundation.JSONSerialization` | HTTP/1.1, SHA-256, HMAC |
| PHP 8.1+ | none fit (`php -S` workers share no memory, §7.10) | `hash_hmac`, `hash` | `json_*` | a `stream_socket_server` loop with fibers |
| Ruby 3.0+ | none (WEBrick left the standard library in 3.0) | `openssl` (default gem) | `json` (default gem) | HTTP/1.1 over `socket` |

A JSON value written by hand keeps a number as its source text, so a job's
`data` and `result` round-trip byte for byte, including integers past 2^53
that a JavaScript peer could not represent.

### 3.3 The same handlers, the same configuration

Each reference ships the same demonstration handlers, which are also what
the conformance run drives:

| Name | Does |
|---|---|
| `echo` | answers its `data` |
| `progress` | reports progress 50, logs `half way`, answers `{ "done": true }` |
| `fail` | throws a retryable error, `{ name: "Error", message: data.message ?? "failed" }` |
| `fatal` | throws `UnrecoverableJobError` |
| `slow` | waits `data.ms` (default 60 s), reporting progress every `data.everyMs` when given, until its time runs out or it is cancelled |

Configured by the environment, the names `spawnExecutor` already uses with
the rest added (asked, §12 Q-D2):

| Variable | Default | Meaning |
|---|---|---|
| `EXECUTOR_SECRET` | required | the secret, at least 32 bytes; several separated by commas, the first signing |
| `EXECUTOR_NAME` | the language | `name` in the handshake |
| `EXECUTOR_HOST` | `127.0.0.1` | the address to listen on |
| `EXECUTOR_PORT` | `0` | the port; `0` takes a free one |
| `EXECUTOR_PATH` | `/bun-jobs` | the mount path |
| `EXECUTOR_HEARTBEAT_MS` | `5000` | a stream's heartbeat interval, capped at 8000 |
| `EXECUTOR_MAX_CONCURRENCY` | `64` | attempts at once |
| `EXECUTOR_MAX_BATCH` | `1` | jobs per invoke |
| `EXECUTOR_MAX_DURATION_MS` | `300000` | the longest attempt |
| `EXECUTOR_MAX_BODY_BYTES` | `1048576` | the largest body read |
| `EXECUTOR_DRAIN_GRACE_MS` | `30000` | how long SIGTERM waits for what runs |

And it writes one JSON line per event on standard output, which is how the
kit (§4) finds it and counts what ran:

```text
{"listening":"http://127.0.0.1:41234/bun-jobs","pid":12345}
{"ran":"echo","job":"42","attempt":1,"at":1790000000000}
```

### 3.4 Validation without a schema library

`openapi.json` is the full schema. A reference checks what its decisions
read: that the body is an object with `v`, a known request `op` and a string
`id`; for `invoke`, `now`, `deadlineAt` and `namespace`/`queue` of the right
types, a `worker` object, and each job's `id`, `name`, `attempt` (an integer
from 1), `idempotencyKey`, `fence` (the fence pattern), `delivery`; for
`status` and `cancel`, the job references. Anything else is passed over, as
§2's "unknown members are ignored" allows. The conformance run checks the
refusals it can see (§5.1); a reference never accepts what the TypeScript
executor refuses on those members.

### 3.5 The self-test mode

Each reference also runs as `<executor> --self-test`: it reads one JSON
document on standard input and writes its own computations on standard
output, from **inputs only** (no expected values are sent), so an executor
cannot pass by echoing:

- every signature of Appendix V.1: the header it would send for each
  secret, direction, `t` and body or id; and whether it verifies each
  published header (with a rotation list, and a tampered copy);
- V.2's `secretHash`;
- V.3's accepted frames: the frame it would write for each `sid`, `dir`,
  `seq`, `ack` and `json`.

The Bun side (§5.1) feeds it the vectors parsed from `PROTOCOL.md`'s
Appendix V and `__tests__/remote/fixtures/text-frame-vectors.json`, compares,
and as its negative control feeds a vector with one input changed and
checks the answer no longer matches. The refused frames of V.3 are a
receiver's, which an HTTP executor never is; they join the self-test with
the TCP binding.

## 4. The kit hook: running an external executor process

`packages/jobs/__tests__/helpers/spawnExecutor.ts` (2a9) already runs the
TypeScript executor in a process a test can freeze, thaw and kill. D2
generalises it, without changing what it returns:

```ts
/** How to start one external executor: any language, any command. */
export interface ExternalExecutorSpec {
  /** What the reports call it: "rust", "python", "bun". */
  label: string;
  /** The command and its arguments; run under coreutils `timeout` where it exists. */
  command: readonly string[];
  /** Its working directory. Default: the test's. */
  cwd?: string;
  /** Added to the environment; the `EXECUTOR_*` variables of §3.3 go here. */
  env?: Record<string, string>;
  /** How long it may take to print its `listening` line, in ms. Default 20_000. */
  readyTimeoutMs?: number;
}

/** Starts it, resolves once it listens; killed at the test process's exit. */
export function spawnExternalExecutor(
  spec: ExternalExecutorSpec,
): Promise<SpawnedExecutor>;
```

`SpawnedExecutor` gains `stop()` (SIGTERM, then waits for the exit: the
drain check) and `output` (its stderr, for a failure's report).
`spawnExecutor()` becomes `spawnExternalExecutor` with the Bun fixture's
command, so every existing caller is unchanged.

**How Track E builds on it.** Phase 3's `conformRemoteExecutor({ url,
secret, echoName, … })` stands up nothing: it takes a URL. So the hook
stays below it: a test (or `scripts/executors.ts`) starts the process with
`spawnExternalExecutor`, passes its `url` to the kit, and keeps the handle
for what the kit cannot do over the wire (count runs, SIGSTOP for the
frozen-executor check, SIGTERM for drain). D2's black-box checks
(`__tests__/helpers/executorConformance.ts`, §5.1) are written as a list of
`{ id, group, run(context) }` so Track E can lift them into `./remote/testing`
as the HTTP part of `conformRemoteExecutor`, and `spawnExternalExecutor`
beside `spawnExecutor` when the fakes move there. Until then it is internal
to the tests; nothing is exported.

### 4.1 On the kit's spawn (batch 5, part 1)

Since Track E's E2b (`signal`, `onStderr`, promise-returning `freeze`,
`thaw`, `stop` on `lib/remote/testing/spawn.ts`), `spawnExternalExecutor` is
a thin wrapper over the kit's `spawnExecutor` on both paths. On the host it
passes the spec through, with a 300 s lifetime (coreutils `timeout -s
KILL`). In a container the command is `containerCommand(...)`, the
`docker run` with `LIFETIME_WATCHDOG` inside bounding the executor to 300 s,
and the kit's `signal` hook sends each signal by container name:
`SIGSTOP` `docker pause`, `SIGCONT` `docker unpause`, `SIGTERM` `docker kill
--signal TERM`, `SIGKILL` `docker kill`. The `docker` client's own bound is
the kit's lifetime, 30 s past the watchdog's, so the watchdog ends the
container first. A container that never listened is killed by name; the
exit reaper is kept. The helper's own `docker run` reader, stdout parser and
signalling (about 150 lines) are gone.

Every executor also runs E6's registry as one test,
`tiers: the kit's wire, handlers and process checks pass`, in each target's
`remote executor conformance: <lang>` block: `conformRemoteExecutor` with
`handlers` (the contract's names) and `process` (an instance started with
`EXECUTOR_MAX_BATCH=4`, so the batching check runs, and `ctx.spawn` for the
instances the process tier signals). It must report no failed check and no
skipped one outside `e2e.*`, which is not asked for there (D's own
end-to-end checks cover it).

Negative controls, 2026-12-29: with the hook's map wrong (`SIGSTOP` to
`unpause`, `SIGTERM` to a plain `kill`) Go in its container fails
`drain.sigterm` and `frozen.http-stream`; with Python's `progress` logging
`halfway` the tier test fails, naming
`executor.handlers.progress-and-logs`.

## 5. The conformance run

### 5.1 What it checks

Run against the TypeScript executor first (served by the Bun fixture under
the same hook), so every check is proved on a known-good executor before it
judges another. Each check has a stable id and is skipped, and reported
skipped, when it needs a feature the handshake does not list.

| Group | Checks |
|---|---|
| vectors | the self-test (§3.5), and its negative control |
| probes | `/healthz` and `/readyz` under the path and at the root; `HEAD` |
| handshake | unsigned: the public document, no signature; signed: the full document, signed and verifying as a response, the id echoed, `secretHash`; signed with another key: `authenticated: false`, public only |
| signing | none `401 SIGNATURE_MISSING`; another key and a mutated body `SIGNATURE_INVALID`; a request signed as a response `SIGNATURE_INVALID`; `t` 301 s ahead and behind `SIGNATURE_TIMESTAMP`; the same request twice `REPLAYED`; refusals unsigned; a rotation (the executor started with two secrets: the second verifies, the first signs) |
| versions | header `2` `400 UNSUPPORTED_PROTOCOL` with `supported`; body `v: 2` the same, signed |
| limits and shape | `413 TOO_LARGE`; not JSON, a job id twice, a missing member `400 VALIDATION`; an unknown op and `invoke-result` sent as a request `UNSUPPORTED_OP`; `PUT` `405` with `allow` |
| invoke | `echo` round-trips its data exactly (Unicode, nesting, a large integer); `progress` carries progress and logs; `fail` is `failed`; `fatal` is `failed-fatal`; an unknown name is `handler-not-found`; two jobs past `maxBatch` 1: the second `rejected BUSY`; at capacity (`EXECUTOR_MAX_CONCURRENCY=1`) `rejected BUSY` with `retryAfterMs` |
| time | `timeoutMs` 300 fails `failed` within it; `deadlineAt - now` of 300 with `now` an hour from the executor's clock fails within it (the worker's clock, not its own) |
| idempotency | the same attempt again (a new id, `delivery` 2): the same outcome, and the stdout report shows one run; a redelivery while running waits for it |
| fencing | an older claim after a newer one `STALE_FENCE`; equal instants with different tokens both run |
| status, cancel | `done` with the outcome and without `job`/`attempt`, `running`, `unknown`; a cancel of a running `slow` answers `cancelled: true` and its invoke `fail`s; of an unknown one `cancelled: false` |
| ping, health, canary | `pong` with `capacity`; `health-result` `ok`; the canary's progress values, log line and `{ nonce, checks }`, and malformed data `failed-fatal` |
| stream | SSE: `: open` first, every frame verifying under the invoke's id with `seq` from 1, the order of B.2, `close COMPLETE`; NDJSON when preferred; a heartbeat inside a quiet `slow` job; a re-attach from `last-event-id` 2, a tampered re-attach `SIGNATURE_INVALID`, an unknown stream `404 ATTEMPT_UNKNOWN` (with `stream-resume`) |
| drain | SIGTERM: `/readyz` `503 draining`, a new invoke `rejected DRAINING`, the running job still answered, then the process exits |
| end to end | a real `RemoteWorker` over `http` and over `http-stream` completes `echo`, retries `fail`, ends `fatal`, its canary passes and its health is `healthy` (or `degraded` `no-in-attempt-reporting` over `http`) |
| frozen | SIGSTOP mid-attempt over `http-stream`: the attempt fails `RemoteAttemptLostError` within the liveness bound (2a9a's check, on the external process) |

### 5.2 Negative controls

Every guarantee the run claims has a planted fault that makes its check
fail, run once per language and reported:

- **A wrong MAC**: the run goes through `interceptingHttpProxy` (2a9b's),
  which flips one hex digit of every answer's `bun-jobs-signature` and one
  character of every frame's MAC: the handshake, invoke and stream checks
  must fail.
- **No fencing**: a re-signing proxy (it holds the secret, as a test can)
  rewrites the older claim's `claimedAt` to a newer one before the executor
  sees it: the fencing check must fail.
- **The vectors**: one input changed (§3.5).

Planting the faults outside the executor keeps the references free of
test-only switches a reader would copy.

### 5.3 The manifest

`executors/<lang>/executor.json` tells the run how to build and start a
reference:

```json
{
  "lang": "rust",
  "tools": [{ "name": "cargo", "version": ["cargo", "--version"] }],
  "build": [["cargo", "build", "--release", "--offline", "--quiet"]],
  "run": ["target/release/bun-jobs-executor"],
  "bindings": ["http", "http-stream"]
}
```

## 6. How the repository runs them

- **`packages/jobs/__tests__/remote/remote-polyglot.test.ts`** runs §5.1
  for each language named in `BUN_JOBS_TEST_EXECUTORS` (a comma list, or
  `all`), building it first. Unset, it skips visibly, naming the variable,
  as the database suites do; a language named whose toolchain is missing
  **fails**, since a set variable is a claim of coverage (the rule
  `reportUnreachable` follows). It also always runs the checks against the
  TypeScript executor, so the checks themselves stay proved in every
  `bun run test` of @bunnery/jobs.
- **`scripts/executors.ts`** is the front:
  - `--list` prints each language, its tools and whether each was found,
    with its version;
  - `--only <lang>` (repeatable, or a comma list) chooses which;
  - with neither `--only` nor `--require`, every language whose tools are
    found runs, and each missing one prints `SKIP <lang>: <tool> not found`;
  - `--require <lang>` (repeatable, or `all`) makes a missing tool for that
    language exit 1;
  - each run is `bun test __tests__/remote/remote-polyglot.test.ts` in
    `packages/jobs` with `BUN_JOBS_TEST_EXECUTORS=<lang>`, one language at a
    time, its exit status reported per language and the worst returned.
  It is a root script, so it is linted, formatted and tested with the others
  (`scripts/__tests__/executors.test.ts`, over a fixture tree of manifests
  with fake tools on `PATH`).
- **The gate.** Proposed (§12 Q-D4): `bun scripts/executors.ts` once per
  merge window, through the heavy-run wrapper (the builds use several
  cores), and on every PR that touches `executors/**`, `lib/remote/**` or
  `docs/remote/**`; never per PR otherwise. The TypeScript executor's run is
  in every @bunnery/jobs suite already.
- **Both Buns.** The conformance side runs under 1.5.0 and 1.4.2, like any
  focused test; the executors do not use Bun.
- **Lint and format.** `bun fmt --check` at the root covers
  `executors/node/*.mjs` and the manifests. Each language's own formatter
  and linter (`cargo fmt --check` and `cargo clippy`, `gofmt -l`, `dotnet
  format --verify-no-changes`, `ruff` is not standard library and stays
  out) run from `scripts/executors.ts --lint` where the toolchain ships one,
  reported but not gating (§12 Q-D5).
- **Where builds write.** In place (`target/`, `bin/`, `obj/`, `build/`),
  each listed in `executors/.gitignore`, under the checkout and so under
  `~/Desktop/projects`.

## 7. Per language

Effort counts the executor, its guide, its manifest and its first green
conformance run; the shared kit (§4, §5) and the script are counted once
(§11).

| # | Language | Toolchain here | Notes | Effort |
|---|---|---|---|---|
| 7.1 | **Node.js** | node 24.22 | `node:http`, `node:crypto`, one `executor.mjs` with JSDoc types. The closest to the TypeScript executor, and so the baseline the others are compared with by eye | 1 d |
| 7.2 | **Python** | python3 3.14 | `ThreadingHTTPServer`, a thread per attempt with a `threading.Event` as its signal; chunked SSE written by hand. Supports 3.10+ | 1.5 d |
| 7.3 | **Rust** | rustc/cargo 1.95 | std only: `TcpListener`, a thread per connection and per attempt, `mpsc` for stream frames; SHA-256, HMAC, a JSON value (numbers kept as text) and HTTP/1.1 written by hand, about 1,200 lines in a few modules; `cargo build --offline` | 2.5 d |
| 7.4 | **C++** | g++ 15 | C++20, std and POSIX sockets only, the same pieces as Rust by hand; a `Makefile` (no CMake here); `-Wall -Wextra -Werror`, and a sanitizer build (`-fsanitize=address,undefined`) the run uses | 3 d |
| 7.5 | **Java** | OpenJDK 17 | `HttpServer` with a thread pool, `Mac`, a small JSON class; `javac` and `java -cp`, no Maven or Gradle | 2 d |
| 7.6 | **Go** | missing | `net/http`, `encoding/json` (`json.RawMessage` keeps data exact), goroutines and `context` for the signal. The shortest after Node | 1 d |
| 7.7 | **C#** | missing | ASP.NET Core minimal API (Kestrel, in the SDK, no NuGet), `CancellationToken`, `System.Text.Json`'s `JsonElement` | 1.5 d |
| 7.8 | **Kotlin** | missing | the JDK classes from Kotlin, coroutines are a library so threads; builds with `kotlinc` to a jar. A port of 7.5, idiomatic rather than translated. *As built:* 7.5's structure kept, so the two read side by side, in Kotlin's idioms (`fun interface` handlers, `data class Num`, local functions); built by `build.sh` with `kotlinc` or Gradle's embedded compiler | 1.5 d |
| 7.9 | **Swift** | missing | on Linux no HTTP server and no HMAC in the toolchain without packages: Glibc sockets and SHA-256 by hand, `Foundation.JSONSerialization` (which turns numbers into `NSNumber`: a large integer needs care). On macOS CryptoKit exists, but the reference stays one source for both. *As built:* its own ordered JSON value and strict parser instead of `JSONSerialization` (member order, `true` against `1`), Glibc sockets, so Linux only; `swift format lint` clean under a 4-space `.swift-format` | 3 d |
| 7.10 | **PHP** | missing | the built-in server is wrong for it: `PHP_CLI_SERVER_WORKERS` forks workers that share no memory, so the replay cache, the idempotency record and the fences would be per worker, which §7 forbids within one executor. So a `stream_socket_server` with `stream_select`, attempts in `pcntl_fork`ed children reporting over pipes (`pcntl` is in the CLI on Linux), one parent holding the state. The hardest here. **As built (D11):** no `pcntl` in the official image, so no fork: one process, one `stream_select` loop, a Fiber per request and per attempt, the state in that process; a handler that blocks holds every request, which its README says. SIGTERM reaches it through `run.sh`, which writes `drain` on its standard input. `stream-resume` is in | 3 d |
| 7.11 | **Ruby** | missing | `TCPServer` and a thread per connection and attempt, `OpenSSL::HMAC`, `json`; HTTP/1.1 by hand | 1.5 d |

`stream-resume` is in every reference that streams; a reference where it
costs more than a day (PHP) may leave it out and not advertise it, which the
protocol allows and the run then skips.

## 8. The missing toolchains

Measured here on 2026-12-26 (Ubuntu 26.04.1 LTS, x86_64): `apt-cache show`
for the archive's packages (Installed-Size, the package alone, without the
dependencies it pulls) and `snap info` for the snaps' download sizes.
Nothing was installed. Docker image sizes are **not measured**: they are
the publishers' usual uncompressed sizes, to be checked with `docker pull`
if that route is chosen.

| Language | Tool | Ubuntu archive | Snap | Official installer | Docker image |
|---|---|---|---|---|---|
| Go | `go` | `golang-go` → `golang-1.26-go` 1.26.8, 79 MB | `go` 1.27.5 (Canonical), 66 MB, classic | go.dev tarball, about 75 MB download | `golang:1.27`, about 800 MB |
| C# | `dotnet` | `dotnet-sdk-10.0` 10.0.116, 342 MB plus its runtime packs | `dotnet` 11.0.1 (Canonical), 39 MB, classic (a manager that downloads SDKs) | `dotnet-install.sh`, into `~/.dotnet` | `mcr.microsoft.com/dotnet/sdk:10.0`, about 900 MB |
| Kotlin | `kotlinc` | `kotlin` 1.3.31: far too old (2019) | `kotlin` 2.5.0 (JetBrains), 133 MB, classic | GitHub release zip, about 80 MB | none official; a JDK image plus the zip |
| Swift | `swiftc` | `swiftlang` 6.1.3, 2.4 GB | none | swift.org tarball, about 800 MB download | `swift:6.1-slim` (runtime) and `swift:6.1`, about 2.5 GB |
| PHP | `php` | `php-cli` → `php8.5-cli` 8.5.4, 12 MB | none | (distribution packages) | `php:8.5-cli`, about 500 MB |
| Ruby | `ruby` | `ruby` → `ruby3.3` 3.3.8 with `libruby3.3`, 29 MB | `ruby` (classic, community) | (distribution packages, or `ruby-install`) | `ruby:3.4-slim`, about 200 MB |

**The Docker route.** Docker 29.10 is here (the snap, which cannot read
`/tmp`, so the build mounts `executors/<lang>` from the checkout). A manifest
could carry a `docker` form, `{ "image": "golang:1.27", "build": […],
"run": […] }`, run with `--network host` so the executor listens on the
host's loopback. It installs nothing on the host, but pulls several GB, makes
each run slower to start (seconds per container), and needs the network on
first use.

**Decided** (D-6): everything missing runs in Docker. The images pulled,
with their tags and sizes as `docker image ls` reports them, are listed in
§8.1 as each language is built. What follows was the recommendation the
user did not take.

**Recommendation** (asked, §12 Q-D1):

- **The Ubuntu archive** for Go (79 MB), PHP (12 MB) and Ruby (29 MB): small,
  signed, updated with the system, and recent enough (Go 1.26, PHP 8.5,
  Ruby 3.3).
- **The archive** for C# too (`dotnet-sdk-10.0`, about 450 MB with its packs):
  Microsoft's current LTS, built by Canonical; the snap is a manager that
  downloads SDKs on its own.
- **The snap** for Kotlin (JetBrains' 2.5.0, 133 MB), since the archive's is
  from 2019.
- **Docker for Swift only**, or Swift left until it is wanted: 2.4 GB from
  the archive for one reference is the largest cost here, and the image keeps
  it off the host.

The executors' code does not depend on the choice: `scripts/executors.ts`
finds a tool on `PATH` whichever way it came.

### 8.1 The images pulled

| Language | Image | Size | Pulled |
|---|---|---|---|
| Go | `golang:1.27` (Go 1.27.5, digest `sha256:3e9fdd830830…`) | 887 MB on disk | 2026-12-26 |
| PHP | `php:8.5-cli` (PHP 8.5.14, digest `sha256:50449b46baf9…`; no `pcntl`, so `run.sh` turns SIGTERM into a drain line on standard input) | 572 MB on disk | 2026-12-26 |
| Ruby | `ruby:3.3` (Ruby 3.3.14, json 2.7.2, openssl 3.2.4, digest `sha256:8a8d74808599…`) | 1.09 GB on disk | 2026-12-26 |
| C# | `mcr.microsoft.com/dotnet/sdk:10.0` (SDK 10.0.405, digest `sha256:20ea3ff66cb4…`; the project targets `net10.0`, its only runtime) | 911 MB on disk | 2026-12-26 |
| Swift | `swift:6.1` (Swift 6.1.3, digest `sha256:2f011429ef0f…`; builds and runs in the one image) | 3.37 GB on disk | 2026-12-26 |
| Kotlin | `gradle:jdk17` (Gradle 9.9.4 on Eclipse Temurin 17.0.21.1, digest `sha256:b1519855caf6…`; the user's choice, 2026-12-26). No `kotlinc`: `build.sh` runs the compiler Gradle embeds, `lib/kotlin-compiler-embeddable-2.4.21-min.jar`, an internal jar of Gradle's (it carries Kotlin 2.4.21), with Gradle's `kotlin-stdlib-2.4.21.jar`, and packs the standard library into one runnable jar | 818 MB on disk | 2026-12-26 |

Inside a container, the executor's life is bounded by a watchdog in POSIX
`sh` (`LIFETIME_WATCHDOG` in the spawn helper), not coreutils' `timeout`:
`gradle:jdk17` ships uutils' `timeout` 0.10.0, which exits 143 on a SIGTERM
whatever the command's own status (measured: the JVM exited 0, the
container 143; GNU's 9.7 in `golang:1.27` passed the 0 on). The watchdog
passes SIGTERM to the command alone, keeps its stdin, and kills it after
the lifetime (137).

## 9. Documentation

- **`executors/<lang>/README.md`, one guide per language**: what it
  implements and leaves out (§2's table, filled in), how to build and run it,
  its configuration (§3.3), how to replace the handlers, how to serve it in
  production (TLS in front, idle timeouts longer than the longest job, one
  instance unless the store is shared), and how to run its conformance. Written
  for someone who has never seen this repository: no plan citations.
- **`executors/README.md`**: the index, and the toolchain table.
- **`packages/jobs/docs/remote/README.md`** gains one row, "Start from an
  executor in your language", pointing at `executors/`; **PROTOCOL.md** names
  the references in its first section. Both are shared files (TEAM.md):
  the hand-over says so.
- **The site** (asked, §12 Q-D3): the references are repository files, not a
  package, so the recommendation is one page under the jobs section, "Remote
  executors in other languages", listing them with links into the
  repository, written once the first five pass; the skill's jobs reference
  gains one line in its hand-written part.

## 10. TCP (D16, batch 5)

Track C's fixture moved into `executors/python/` as `tcp_executor.py`, over
the shared protocol module (`bunjobs_protocol.py` gained the binary frame:
`encode_binary`, `open_binary`, `session_keys`), and serves the same
handlers, store and attempts as `http_executor.py`. Each other reference
gains `tcp+tls` where its standard library has TLS (Go, C#, Java, Kotlin,
Node, Python, Ruby, PHP); Rust, C++ and Swift have no TLS without a library,
which would break §3.2, so they get `unix` and loopback `tcp://` only.
Sealed `tcp://` needs AES-GCM, which Go, C#, Java, Kotlin, Node, Ruby
(`openssl`) and PHP (the `openssl` extension) have, and Python, Rust, C++
and Swift do not without a library: those close a `hello` asking for
`seal`, and a plain session from anywhere but loopback.

### 10.1 What a reference's tcp server does

- Starts from `executor.json`'s `tcp.run` (or its `run` with
  `EXECUTOR_BINDING=tcp`), on `EXECUTOR_UNIX` when set, with TLS when
  `EXECUTOR_TLS_CERT` and `EXECUTOR_TLS_KEY` are set, and prints
  `{"listening":"tcp://…"}` (`tcp+tls://`, `unix://`).
- The preface, then the `hello` checked in order (MAC under any key, `t`
  within 300 s, unseen nonce, version 1, `seal` only for a sealer); any
  refusal is a close with no answer. The `welcome` is MAC'd with the key
  that verified the `hello`, under its nonce.
- `pn` strictly up (else `VALIDATION`), `seq` duplicates dropped, a gap
  `SEQUENCE_GAP`, a reflected frame `SIGNATURE_INVALID`, an ack above what
  was sent `VALIDATION`; a bare `ack` after `ackDelayMs`.
- invoke (the HTTP envelope with `worker` from the `hello`), status,
  cancel, health, ping; `accepted`, `progress`, `log`, then the outcome
  without its logs; heartbeats with `running` and `capacity`; a gateway-only
  op answered `problem UNSUPPORTED_OP`.
- SIGTERM: `close DRAINING drain:true` on each session, new jobs rejected
  `DRAINING`, running outcomes delivered, exit 0.
- No resume (`resumed: null`): the worker's `status` on the next session is
  answered from the store. No mTLS.

### 10.2 The checks

`packages/jobs/__tests__/helpers/executorTcpConformance.ts`, wired into
`remote-polyglot.test.ts` as `remote executor conformance: <lang> tcp` for a
manifest with a `tcp` member, and for the TypeScript reference
(`conformance-executor.ts` with `EXECUTOR_BINDING=tcp`, on `serveTcp`):

- `vectors.binary` (the self-test's `binary`, `binaryOpen`, `sealKeys`
  against `binary-frame-vectors.json`; sealed vectors only for a sealer),
  with a negative control;
- 27 session checks over a raw client (`tcp.*`) and 6 with a real
  `RemoteWorker` (`tcp-e2e.tcp`, `.unix`, `.tls` with an openssl
  certificate, `.wrong-secret`, `.lan`, `.concurrent`);
- `tcp.lan-seals` and `tcp-e2e.lan` (another instance on `0.0.0.0`,
  reached by the machine's first non-loopback IPv4, skipped visibly without
  one): a sealer seals a plain session it was not asked to seal and a worker
  completes jobs over it; a non-sealer closes it and runs nothing.
  `tcp-e2e.concurrent`: four 400 ms jobs on one session in under 1.5 s.
  `tcp.drain-any-thread` (a Linux host only): SIGTERM sent with `tgkill` to
  a thread other than the first that does not block it, as the kernel may
  deliver a process's signal, still drains. It found that Python's
  executor, whose handler runs only on the main thread, waited in
  `accept()` until the next connection; it now waits in `select` on the
  listener and a `signal.set_wakeup_fd` socket.
  With these, Node (a sealer) covers what Track C's
  `fixtures/polyglot/python_tcp_executor.py` and `remote-tcp-python.test.ts`
  did (sealed and MAC'd sessions over `tcp:`, refusal by closing, a Unix
  socket, TLS, rotation, a wrong secret, concurrency), and both were
  removed in Node's commit.
- negative controls: a proxy flipping every tag the executor sends fails
  `tcp.welcome`, `tcp.ping` and `tcp.invoke`; a proxy rewriting every fence
  to a newer claim fails `tcp.fencing`.

Measured 2026-12-29: TypeScript and Python 33/33 tcp (89/89 with HTTP) on
Bun 1.5.0 and 1.4.2; planted faults in `tcp_executor.py` (gap ignored,
window ×10, replay cache off) each fail their check. With the LAN and
concurrency checks, TypeScript, Python and Node 36/36 each; planted faults
in Node (no seal unless asked, the wrong direction key, one nonce constant
for both directions) fail `tcp.lan-seals`, `tcp.seal` and `vectors.binary`. Go in
`golang:1.27`: 37/37 tcp (`tcp.drain-any-thread` skipped visibly, as a
container's pid is the docker client's); a wrong direction key and an
ignored gap fail `tcp.seal` and `tcp.seq-gap`. Java on the host (OpenJDK
17.0.21.1): 37/37 tcp, `tcp.drain-any-thread` included; the wrong direction
key, an ignored gap and one nonce constant for both directions fail
`tcp.seal`, `tcp.seq-gap` and `vectors.binary`. Kotlin in `gradle:jdk17`
(Kotlin 2.4.21): 37/37 tcp; the same three plants fail the same three
checks. C# in `mcr.microsoft.com/dotnet/sdk:10.0`: 37/37 tcp, and the same
three plants fail the same three checks. Ruby in `ruby:3.3` (`lib/tcp.rb`,
OpenSSL's AES-GCM and HKDF, a thread per session and per attempt): 37/37 tcp,
and the same three plants fail the same three checks. PHP in `php:8.5-cli`
(`src/tcp.php` on the executor's own `stream_select` loop, a fiber per
attempt, `openssl_encrypt` and `hash_hkdf`, SIGTERM through `run.sh`'s
`drain` line): 37/37 tcp, and the same three plants fail the same three
checks. Rust on the host (`src/tcp.rs`, std only, a thread per session and
per attempt, HKDF over its own HMAC for the self-test's keys; no TLS, no
seal): 37/37 tcp; its plants: accepting a hello that asks to seal fails
tcp.seal, an ignored gap fails tcp.seq-gap, and the same HKDF info for both
directions fails vectors.binary.
C++ on the host (`src/tcp.hpp`, the standard library and POSIX sockets, a
thread per session and per attempt; no TLS, no seal): 37/37 tcp, also
under `make SANITIZE=1`, and the same three plants fail the same three
checks. Swift in `swift:6.1` (`Sources/Tcp.swift`, Foundation, Dispatch and
Glibc, a thread per session and per attempt; no TLS, no seal): 37/37 tcp,
`swift format lint` clean, and the same three plants fail the same three
checks.

| Language | Channels | Seals | State |
|---|---|---|---|
| Python | tcp (loopback), unix, tcp+tls | no | built |
| Node | tcp, unix, tcp+tls | yes | built (`EXECUTOR_BINDING=tcp` in `executor.mjs`) |
| Go | tcp, unix, tcp+tls | yes | built (`tcp.go`, `EXECUTOR_BINDING=tcp`) |
| Java | tcp, unix, tcp+tls | yes | built (`Tcp.java`, `EXECUTOR_BINDING=tcp`) |
| Kotlin | tcp, unix, tcp+tls | yes | built (`Tcp.kt`, `EXECUTOR_BINDING=tcp`) |
| C# | tcp, unix, tcp+tls | yes | built (`Tcp.cs`, `EXECUTOR_BINDING=tcp`) |
| Ruby | tcp, unix, tcp+tls | yes | built (`lib/tcp.rb`, `EXECUTOR_BINDING=tcp`) |
| PHP | tcp, unix, tcp+tls | yes | built (`src/tcp.php`, `EXECUTOR_BINDING=tcp`) |
| Rust | tcp (loopback), unix | no | built (`src/tcp.rs`, `EXECUTOR_BINDING=tcp`) |
| C++ | tcp (loopback), unix | no | built (`src/tcp.hpp`, `EXECUTOR_BINDING=tcp`) |
| Swift | tcp (loopback), unix | no | built (`Sources/Tcp.swift`, `EXECUTOR_BINDING=tcp`) |

## 11. Parts

| Part | What | Depends on | Effort |
|---|---|---|---|
| D1 | This plan | — | 0.5 d |
| D2 | The hook (§4), the checks (§5.1, §5.2) proved on the TypeScript executor, `remote-polyglot.test.ts` | — | 2 d |
| D3 | `scripts/executors.ts` and its test, `executors/README.md`, `executors/.gitignore` | D2 | 1 d |
| D4 | Node.js | D2 | 1 d |
| D5 | Python | D2 | 1.5 d |
| D6 | Java | D2 | 2 d |
| D7 | Rust | D2 | 2.5 d |
| D8 | C++ | D2 | 3 d |
| D9 | The docs rows, the site page, the skill line | D4–D8 | 0.5 d |
| D10–D15 | Go, C#, Kotlin, Swift, PHP, Ruby | the toolchain decision | 11.5 d |
| D16 | TCP in the references | 2c | planned then |

D4 to D8 are independent of each other once D2 is in; each is its own
commit, stacked on D3.

## 12. Questions for the user

All six were answered on 2026-12-26 (D-6 to D-9): Q-D1 took Docker for
every missing toolchain, the others as recommended.

- **Q-D1. The missing toolchains.** Install Go, PHP, Ruby and the .NET SDK
  from the Ubuntu archive, Kotlin from JetBrains' snap, and run Swift in
  Docker (or leave Swift for later)? *Recommended* as §8 says.
- **Q-D2. The executors' interface names**: the `EXECUTOR_*` variables of
  §3.3 (the three `spawnExecutor` uses, and eight more), the stdout lines
  `{"listening"…}` and `{"ran"…}`, the `--self-test` flag, the
  `executor.json` manifest, and the test variable `BUN_JOBS_TEST_EXECUTORS`.
  *Recommended* as written; none is part of a package.
- **Q-D3. Where the guides live**: a README per language under `executors/`
  and one site page listing them (*recommended*), or a site page per
  language?
- **Q-D4. The gate**: `scripts/executors.ts` once per merge window and on
  PRs touching `executors/**`, `lib/remote/**` or `docs/remote/**`
  (*recommended*), or on every PR?
- **Q-D5. The languages' own linters** (`cargo clippy`, `gofmt`, `dotnet
  format`, `-Werror`): reported but not gating (*recommended*), or gating?
- **Q-D6. Java and Kotlin**: two folders, Kotlin idiomatic and standalone
  (*recommended*, as named), or one `jvm/` folder sharing the JSON and
  signing classes?

## Corrections to the parent plans

- `remote-transports.md` §11.1's file table and §11.3 item 8 put the Python executor at
  `docs/remote/polyglot/python-tcp/executor.py`. It is now Track C's test
  fixture, then `executors/python/` (D-5). §11.7's "The Python executor
  passes `conformRemoteExecutor`" holds for every reference here.
- `README.md` §7.2's tier 1 names only the Python executor as the proof that
  `PROTOCOL.md` is implementable without this repository; there are now
  eleven, over HTTP first.
