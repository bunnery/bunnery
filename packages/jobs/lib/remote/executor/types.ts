/**
 * The reference executor's public types: what `createRemoteExecutor()` takes,
 * what a handler is handed, and the store it remembers attempts in.
 *
 * Browser-safe: type-only imports of browser-safe modules. Nothing here names
 * a Bun, Node or @bunnery/common type, so the declarations load in an isolate.
 */

import type { RunLogLevel } from "../../api/contract/constants";
import type { RunProgress } from "../../api/contract/types";
import type { RemoteNonceStore } from "../nonce";
import type { RemoteSecret } from "../signing";
import type {
  RemoteHealthCheck,
  RemoteJobParent,
  RemoteRetainedOutcome,
} from "../types";
import type { JsonObject, JsonValue } from "@bunnery/contract";

/**
 * The job a remote handler is handed: a reduced `Job`. It has the fields an
 * invoke carries, plus `log()` and `updateProgress()`, which travel back with
 * the outcome. Everything on `Job` that needs a driver (`retry()`,
 * `remove()`, `extendLock()`, …) is absent rather than present and broken:
 * the gateway holds the driver and the lease.
 */
export interface RemoteJob<TData = unknown> {
  /** The job's id. */
  readonly id: string;
  /** The job's name: which handler runs it. */
  readonly name: string;
  /** The job's data, as stored. */
  readonly data: TData;
  /** The queue the job belongs to, as `Job.queue` names it. */
  readonly queue: {
    /** The namespace the queue lives in. */
    readonly ns: string;
    /** The queue's name. */
    readonly queue: string;
  };
  /** The attempt this is, 1-based: `Job.attemptsMade` at the claim. */
  readonly attemptsMade: number;
  /** How many attempts the job has in all; `1` when the gateway did not say. */
  readonly maxAttempts: number;
  /** When the job was created, epoch ms, gateway clock; `0` when not sent. */
  readonly createdAt: number;
  /** The job's priority; `0` when not sent. */
  readonly priority: number;
  /** The repeatable schedule that produced the job, or `null`. */
  readonly repeatKey: string | null;
  /** The job's parent in a flow, or `null`. */
  readonly parent: RemoteJobParent | null;
  /**
   * `<namespace>:<queue>:<jobId>:<createdAt>:<resets>:<attempt>` from a
   * bunnery worker: the same on every delivery of this attempt, and
   * different for any other, a retried job's and a job added again under an
   * earlier job's id included. A handler that writes somewhere durable keys its writes by
   * it, because a push-mode handler must be idempotent: without a store, a
   * redelivered attempt runs again.
   */
  readonly idempotencyKey: string;
  /** `<lockToken>:<processedOn>`, the claim this attempt belongs to; grows with every claim. */
  readonly fence: string;
  /** Appends a line to the outcome's log; answers how many lines it holds. A line after the attempt ended is dropped. */
  log: (line: string) => Promise<number>;
  /** Records the job's progress; the last value travels back with the outcome. A value after the attempt ended is dropped. */
  updateProgress: (value: RunProgress) => Promise<void>;
}

/** What a remote handler is told besides its job: the attempt's signal, clock and channel. */
export interface RemoteContext {
  /**
   * Aborted when the attempt's time runs out (`maxDurationMs`, the job's
   * `timeoutMs` or the invoke's `deadlineAt`, whichever is first) or the
   * gateway cancels it. Long work should check it: the outcome is answered
   * at that moment either way, and what the handler returns afterwards is
   * discarded.
   */
  signal: AbortSignal;
  /** The attempt, 1-based. */
  attempt: number;
  /** How many times this attempt has been delivered, 1-based: above `1` means the gateway did not hear an earlier answer. */
  delivery: number;
  /** The gateway-side worker's incarnation id, to join logs with the Workers page. */
  workerId: string;
  /** The invoke's id (`bun-jobs-id`), to join logs with the gateway's. */
  invokeId: string;
  /** Epoch ms, gateway clock, after which the gateway stops waiting for the answer. */
  deadlineAt: number;
  /** Appends a line to the outcome's log, as `job.log()` does. */
  log: (line: string) => Promise<number>;
  /**
   * A sign of life before a long blocking step. On the unary `http` binding
   * there is no channel to send it on, so it resolves at once; the gateway
   * renews the lease for the whole call regardless.
   */
  heartbeat: () => Promise<void>;
}

/**
 * Runs one job on a remote executor. Same shape as a processor: return the
 * result (any JSON), or throw. An `UnrecoverableJobError`, matched by name,
 * fails the job with no further attempts.
 *
 * Declared as a method so a handler typed for its own data
 * (`(job: RemoteJob<{ url: string }>) => …`) can sit in the `handlers` map
 * beside the others: the executor cannot know each one's data type, and
 * hands each the job it was sent.
 */
export type RemoteJobHandler<TData = unknown, TResult = unknown> = {
  /** The handler. */
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- the method form is what makes the parameter bivariant
  handle(job: RemoteJob<TData>, ctx: RemoteContext): TResult | Promise<TResult>;
}["handle"];

/**
 * What a remote run handler is handed: one run of a runner whose runs happen
 * on this executor (`jobs.remoteRunner()` on the other side). The runner
 * keeps the schedule, the history, overlap, stop and kill; this is the run
 * itself.
 */
export interface RemoteRunContext<TArgs = unknown> {
  /** The run's id, as the runner's history names it. */
  readonly runId: string;
  /** The runner's id: the key it was found under in `runs`. */
  readonly runnerId: string;
  /** The runner's display name. */
  readonly runnerName: string;
  /** The runner's namespace. */
  readonly namespace: string;
  /** The attempt, 1-based. */
  readonly attempt: number;
  /** What started the run: `"schedule"`, `"manual"`, `"queued"` or `"resume"`. */
  readonly source: string;
  /** The run's arguments, as the trigger passed them. */
  readonly args: TArgs;
  /** When the run started, epoch ms, the runner's clock. */
  readonly startedAt: number;
  /** When the runner's own timeout ends the run, epoch ms, or `null` for none. */
  readonly deadline: number | null;
  /**
   * `<namespace>:<runner id>:<run id>:<attempt>`: the same on every delivery
   * of the run. Key durable writes by it: a run whose answer was lost is sent
   * again, and without a store it runs again.
   */
  readonly idempotencyKey: string;
  /** How many times this run has been delivered, 1-based. */
  readonly delivery: number;
  /** The invoke's id (`bun-jobs-id`), to join logs with the runner's. */
  readonly invokeId: string;
  /**
   * Aborted when the run is stopped, killed or times out on the runner's
   * side, or this executor's `maxDurationMs` runs out. The outcome is
   * answered at that moment; what the handler returns afterwards is discarded.
   */
  readonly signal: AbortSignal;
  /** Appends a line to the run's log; answers how many lines it holds. A line after the run ended is dropped. */
  log: (line: string) => Promise<number>;
  /** Records the run's progress; the last value travels back with the outcome. */
  progress: (value: RunProgress) => Promise<void>;
  /**
   * Sends a message to the runner, which emits it as its `message` event.
   * Carried only over a session: answers `true` once handed to one, and
   * `false` when no session carries the run (the `http` and `http-stream`
   * bindings, or a session that has closed). Throws
   * `RemoteMessageTooLargeError` for a message over the session's frame limit,
   * and a `TypeError` for one JSON cannot write (a cycle, a bigint).
   */
  send: <TData>(data: TData) => boolean;
  /**
   * Hears the messages `runner.send()` sends to this run, in the order sent.
   * Messages that arrive before the first listener wait for it. Answers the
   * function that removes the listener.
   */
  onMessage: (listener: (data: JsonValue) => void) => () => void;
}

/**
 * Runs one run of a remote runner: return its result (any JSON), or throw.
 * Keyed by runner id in `createRemoteExecutor({ runs })`.
 */
export type RemoteRunHandler<TArgs = unknown, TResult = unknown> = {
  /** The handler. */
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- the method form is what makes the parameter bivariant
  handle(run: RemoteRunContext<TArgs>): TResult | Promise<TResult>;
}["handle"];

/** The author's readiness checks: run by `/readyz`, a `health` probe and the canary. */
export interface RemoteExecutorHealthOptions {
  /**
   * Answers whether this executor's own dependencies are ready (a model
   * loaded, a GPU, a database). Each check is reported by id; a check that
   * throws, or takes longer than 5 s, reports as a failed `health.check`.
   */
  check?: () => RemoteHealthCheck[] | Promise<RemoteHealthCheck[]>;
}

/**
 * Something an executor remembers about an attempt, stored as JSON. A store
 * never reads inside it; it holds it until its expiry.
 */
export type RemoteExecutorRecord =
  | {
      /** An attempt being run by one executor instance. */
      kind: "running";
      /** The instance running it: a random id per `createRemoteExecutor()` call. */
      instance: string;
      /** The fence of the claim being run. */
      fence: string;
    }
  | {
      /** An attempt answered, and its answer. */
      kind: "done";
      /** The outcome given, without its job and attempt. */
      outcome: RemoteRetainedOutcome;
    }
  | {
      /** The newest fence seen for a job. */
      kind: "fence";
      /** The fence. */
      fence: string;
    }
  | {
      /** Where a `status` question about one job and attempt finds its record. */
      kind: "alias";
      /** The idempotency key the record is under. */
      key: string;
    };

/**
 * Where an executor keeps idempotency records and fences between requests,
 * and across instances when the store is shared.
 *
 * The built-in one, {@link createRemoteExecutorStore}, is in memory: right for
 * a long-lived process, and protecting a warm isolate only. On Cloudflare
 * wrap a KV namespace or a Durable Object behind this interface; on a
 * container fleet, Redis. Every time is the executor's own clock, epoch ms.
 */
export interface RemoteExecutorStore {
  /** The record under `key`, or `undefined` when there is none or it has expired. */
  get: (
    key: string,
    now: number,
  ) =>
    | RemoteExecutorRecord
    | undefined
    | Promise<RemoteExecutorRecord | undefined>;
  /** Stores `record` under `key` until `expiresAt`, replacing what was there. */
  set: (
    key: string,
    record: RemoteExecutorRecord,
    expiresAt: number,
    now: number,
  ) => void | Promise<void>;
  /**
   * Reads the record under `key` (`undefined` when none, or expired), passes
   * it to `change`, and stores what `change` returns; `null` leaves it as it
   * was. Resolves the record that was there **before**.
   *
   * Should be atomic per key: two concurrent calls must not both see the
   * same "before". The built-in store is. A store over a backend without
   * transactions (a KV namespace) may read then write; what is lost then is
   * exactness between two instances racing on one job — both may run it, as
   * a store-less executor would — never a settled job.
   */
  update: (
    key: string,
    change: (
      current: RemoteExecutorRecord | undefined,
    ) => { record: RemoteExecutorRecord; expiresAt: number } | null,
    now: number,
  ) =>
    | RemoteExecutorRecord
    | undefined
    | Promise<RemoteExecutorRecord | undefined>;
}

/** Options for {@link createRemoteExecutorStore}. */
export interface RemoteExecutorStoreOptions {
  /**
   * The most records held at once. Default `10_000`; the store an executor
   * builds for itself is sized from its options instead (`store` below).
   * Past it the oldest record is forgotten **before it expires**: its attempt
   * can then run twice, and its job's fence is lost, so an older claim is no
   * longer refused. Size it above the records one instance writes in an
   * `idempotencyTtl`: up to three per attempt (the attempt, its `status`
   * alias and the job's fence).
   */
  max?: number;
  /**
   * Told when records are forgotten before they expire, with how many: at the
   * first, then at most once a minute with the count since, so a burst is one
   * report. An executor's own store reports here as an `onLog` `warn`. A throw
   * here is swallowed.
   */
  onEvict?: (count: number) => void;
}

/**
 * Somewhere else to run an executor's jobs: the `target` option, in place of
 * `handlers`. The executor still owns everything else (the signature, the
 * idempotency store, the slots, the attempt's time and its cancel); a target
 * moves only the call that runs the job.
 *
 * `remoteExecutorTarget()`, from the package root, builds one that runs a
 * processor file in a fresh container (or a child process, or a `Worker`) per
 * attempt. That one is Bun-only, which is why it is a value handed in here
 * rather than an option this entry resolves itself.
 */
export interface RemoteExecutorTarget {
  /**
   * The job names the target runs, advertised in the handshake. `["*"]` runs
   * every name; a job whose name is not listed is answered
   * `handler-not-found` without reaching the target. At least one name, none
   * of them empty or `bun-jobs:canary`.
   */
  readonly names: readonly string[];
  /**
   * Runs one job, as a handler does: resolve with the result (any JSON), or
   * throw. Called unbound, once per attempt; must stop promptly when
   * `ctx.signal` aborts, since the slot stays taken until it returns.
   */
  readonly run: RemoteJobHandler;
}

/** Options for `createRemoteExecutor()`. */
export interface RemoteExecutorOptions {
  /**
   * What this executor runs, by job name. A handler under `"*"` runs any name
   * with no handler of its own, and the handshake then advertises `["*"]`.
   * The name `bun-jobs:canary` is reserved for the built-in canary.
   *
   * Required unless `target` or `runs` is given; `handlers` and `target` do
   * not mix.
   */
  handlers?: Record<string, RemoteJobHandler>;
  /**
   * Runs every job somewhere else instead of in this process's `handlers`:
   * above all a fresh container per attempt, so a job whose data is hostile
   * meets a disposable sandbox rather than the executor. Build one with
   * `remoteExecutorTarget()` from the package root (Bun only), or supply any
   * {@link RemoteExecutorTarget}. Given with `handlers`, it is a
   * `ConfigError`: a job name would have two places to run.
   */
  target?: RemoteExecutorTarget;
  /**
   * What this executor runs of runners' runs, by runner id: the runs of a
   * `jobs.remoteRunner()` with that id. A handler under `"*"` runs any runner
   * with no handler of its own. The handshake advertises the `run` feature
   * and these ids (`runners`); a runner whose id is not here never sends its
   * runs.
   *
   * Takes `handlers` beside it, and one of the two is required. Given with
   * `target`, it is a `ConfigError`: a target runs jobs, not runs.
   */
  runs?: Record<string, RemoteRunHandler>;
  /**
   * The shared secret every request is verified against and every response
   * signed with. A list accepts any of its keys and signs with the first, for
   * rotation. Each key at least 32 bytes.
   */
  secret: RemoteSecret;
  /** Reported in the signed handshake, so the Workers page can name this deployment. */
  name?: string;
  /**
   * The isolation this executor's handlers run under, declared in every
   * `hello` it sends when it dials a worker (`dialWebSocket`), so a worker
   * gateway queue with `requireIsolation` can refuse an executor that
   * declares less (`ISOLATION_REQUIRED`, WebSocket close 4403).
   *
   * It is this executor's own claim. The worker cannot verify it, so it
   * guards against a misconfigured executor, not a dishonest one: an
   * executor holding the key can declare anything. Unset, it declares none,
   * which counts as `{ boundary: "none", perJob: false, egress: "open" }`.
   */
  isolation?: {
    /** The boundary around each attempt's code: `"none"`, `"container"`, `"gvisor"`, `"microvm"` or `"vm"`. */
    boundary: "none" | "container" | "gvisor" | "microvm" | "vm";
    /** Whether each job gets a boundary of its own. */
    perJob: boolean;
    /** What the code may reach on the network: `"none"`, `"restricted"` or `"open"`. */
    egress: "none" | "restricted" | "open";
  };
  /** The most jobs one invoke may carry. Default `1`. Jobs past it in an invoke are `rejected` `BUSY`, never run. */
  maxBatch?: number;
  /**
   * The longest one attempt may run here, in ms: the platform's own ceiling
   * minus a margin. Default `300_000`. The gateway refuses to send a job
   * whose timeout exceeds it; an attempt that reaches it here is aborted and
   * answered as a timeout.
   */
  maxDurationMs?: number;
  /**
   * The largest request body accepted, in bytes. Default `1_048_576`
   * (1 MiB). A larger one is refused with 413 `TOO_LARGE` before it is read
   * past the cap.
   */
  maxBodyBytes?: number;
  /**
   * The most attempts running at once: the capacity advertised. Default `64`.
   * A job arriving with every slot taken is `rejected` `BUSY`, which does not
   * burn an attempt.
   */
  maxConcurrency?: number;
  /**
   * How long an attempt's outcome is remembered, in ms, so a redelivery is
   * answered from it instead of run again; also how long the job's newest
   * fence is kept. Default `600_000`. `0` turns idempotency, fencing and
   * `status` answers off, and the handshake stops advertising them.
   */
  idempotencyTtl?: number;
  /**
   * Where outcomes and fences are remembered. Default an in-memory store per
   * executor, holding `3 × maxConcurrency × ⌈idempotencyTtl / 1 s⌉` records
   * (at least 10,000; 115,200 with the defaults): every record written in
   * one TTL when each slot finishes one attempt a second. Faster turnover
   * fills it, and the oldest records are then forgotten before they expire,
   * so a redelivered attempt can run twice and a stale claim is no longer
   * refused; each such burst is an `onLog` `warn`.
   *
   * The default is per instance and **lost on a restart**: an attempt
   * redelivered to a restarted or different instance runs again. Give a
   * persistent, shared store (a KV namespace, a Durable Object, Redis) when
   * that matters.
   */
  store?: RemoteExecutorStore;
  /**
   * Where seen signatures are remembered, so a replayed request is
   * `REPLAYED`. Default an in-memory cache per executor; an isolate that
   * wants protection across instances passes a shared one.
   */
  nonces?: RemoteNonceStore;
  /**
   * Called for each line a handler logs, and for the executor's own
   * diagnostics (a failing store), for the platform's logger. A throw here is
   * swallowed.
   */
  onLog?: (level: RunLogLevel, message: string, fields?: JsonObject) => void;
  /** The author's readiness checks. */
  health?: RemoteExecutorHealthOptions;
  /**
   * How often the executor tells the gateway what it is running, in ms:
   * a `heartbeat` on every session and every streamed answer, idle or not.
   * Default `5_000`, from `1_000` to `60_000`. A gateway that asks for a
   * longer interval gets the longer one on a session; a streamed HTTP
   * answer never waits longer than 8 s, inside the 10 s idle timeout of Bun
   * and of common proxies.
   */
  heartbeatMs?: number;
  /**
   * The most one session holds of what it sent and the gateway has not yet
   * acknowledged, in bytes: what a resumed session sends again. Default
   * `4_194_304` (4 MiB), from `65_536` to `268_435_456`. When it is full, new
   * frames wait for the gateway's acknowledgement and are never dropped; a
   * dropped session that fills it can no longer be resumed, and the gateway
   * asks about its attempts with `status` instead.
   */
  resumeBufferBytes?: number;
  /**
   * How long a session whose channel dropped is kept for the gateway to
   * resume it, with its unacknowledged frames, in ms. Default `600_000`
   * (10 minutes), from `1_000` to `86_400_000`. Its attempts run on
   * meanwhile. Past it, or when it cannot be resumed, the outcomes it had
   * not delivered are kept for as long again, and `status` answers from
   * them, with or without an idempotency store.
   */
  resultRetentionMs?: number;
}

/** How a session's channel ended, executor side. */
export interface ExecutorSessionClose {
  /** `true` when either side closed it on purpose; `false` when it dropped. */
  readonly clean: boolean;
  /** The protocol's close code, such as `DRAINING`, when one was sent or heard. */
  readonly code?: string;
  /** Free text, safe to log. */
  readonly reason?: string;
}

/**
 * The channel a host hands {@link RemoteExecutor.acceptSession}: a
 * WebSocket, a stream pair, any transport that carries whole frames both
 * ways, in order. The executor MACs, numbers and reads every frame; the
 * host only moves them.
 */
export interface ExecutorSessionIO {
  /** What the transport carries: its frame encoding and largest frame. */
  readonly capabilities: {
    /** `"text"`: UTF-8 lines (a WebSocket's text messages). `"binary"`: binary frames (a TCP stream's length-prefixed frames). */
    readonly encoding: "text" | "binary";
    /** The largest frame it carries, in bytes. Default 16 MiB. */
    readonly maxFrameBytes?: number;
    /**
     * Whether the channel itself gives confidentiality and integrity: TLS to
     * the gateway, a Unix socket, or a loopback connection. Binary frames
     * only: `false` (the default) seals every frame after the handshake with
     * AES-256-GCM. A gateway may ask for sealing anyway, and gets it.
     */
    readonly confidential?: boolean;
  };
  /** A secret-free label for the executor's logs, e.g. the peer's address. */
  readonly label: string;
  /** Sends one frame to the gateway. Rejects when the channel is gone. */
  readonly send: (frame: Uint8Array) => Promise<void>;
  /** The gateway's frames, in order, each one whole. Ends when the channel does. */
  readonly frames: AsyncIterable<Uint8Array>;
  /** Closes the channel. Called once, when the session ends. */
  readonly close: (options?: {
    /** Free text, safe to log: the protocol's close code. */
    readonly reason?: string;
  }) => Promise<void>;
}

/** One session the executor is serving, from {@link RemoteExecutor.acceptSession}. */
export interface ExecutorSession {
  /** The label the host gave the channel. */
  readonly label: string;
  /**
   * Settles once, when this channel ends for any reason. A session whose
   * channel dropped is kept for a resume on another channel, which
   * `acceptSession` is handed in turn.
   */
  readonly closed: Promise<ExecutorSessionClose>;
  /**
   * Ends the session: sends `close` with `code` (default `DRAINING`) and
   * closes the channel; the session cannot be resumed after. Attempts
   * already running carry on; the gateway asks about them on its next
   * session.
   */
  readonly close: (options?: {
    /** The close code sent. Default `DRAINING`. */
    readonly code?: string;
    /** Free text, safe to log. */
    readonly reason?: string;
  }) => Promise<void>;
}

/** What {@link RemoteExecutor.readiness} says. */
export interface RemoteExecutorReadiness {
  /** Whether it takes new work now: a free slot, every check passing, not draining. */
  readonly ready: boolean;
  /** Why not: `busy`, `checks-failed` or `draining`. */
  readonly reason?: "busy" | "checks-failed" | "draining";
  /** Its slots now. */
  readonly capacity: {
    /** Attempts running. */
    readonly inFlight: number;
    /** The most it runs at once: `maxConcurrency`. */
    readonly max: number;
  };
}

/**
 * The executor `createRemoteExecutor()` builds. It is a fetch handler:
 * mount it wherever a `Request` becomes a `Response` (`Bun.serve({ fetch })`,
 * a Next.js route, a Cloudflare Worker), at any path.
 *
 * `GET` answers the handshake, `POST` the `invoke`, `cancel`, `ping`,
 * `health` and `status` envelopes, and `GET …/healthz` and `GET …/readyz`
 * the platform's own probes.
 *
 * It also serves sessions over any two-way channel (`acceptSession`), says
 * whether it is ready (`readiness`), and shuts down cleanly (`drain`).
 */
export interface RemoteExecutor {
  /** Answers one request. */
  (request: Request): Promise<Response>;
  /**
   * Serves one session over `io` until the channel ends: the gateway's
   * `hello` first (refused, and the channel closed, unless it is signed with
   * the secret and fresh), then its invokes, each job's frames as they
   * happen, and a `heartbeat` every `heartbeatMs`.
   *
   * @throws {ConfigError} when `io` lacks `send`, `frames` or `close`, or
   *   declares an encoding other than `"text"`.
   */
  readonly acceptSession: (io: ExecutorSessionIO) => ExecutorSession;
  /** Whether it takes new work now, and why not: what `/readyz` answers. */
  readonly readiness: () => Promise<RemoteExecutorReadiness>;
  /**
   * Stops taking new work, for a clean shutdown: from now on a new attempt
   * is `rejected` `DRAINING` (which burns no attempt), `/readyz` answers 503
   * `draining`, and every session is told `close` with `drain`. Resolves
   * when the attempts running finish, or after `graceMs`, whichever is
   * first; then it closes every session. Attempts past the grace carry on
   * until their own deadline.
   */
  readonly drain: (options?: {
    /** The longest to wait for running attempts, in ms. Default `30_000`. */
    readonly graceMs?: number;
  }) => Promise<void>;
}
