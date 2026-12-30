/**
 * `createRemoteExecutor()`: the reference remote executor, as a fetch
 * handler.
 *
 * One handler serves every operation of the unary `http` binding:
 *
 * | Request | Answer |
 * |---|---|
 * | `GET` (any path but the two below) | the handshake; the full document, signed, to a signed request |
 * | `GET …/healthz` | `200 {"ok":true}`: the process answers. Unauthenticated, discloses nothing |
 * | `GET …/readyz` | `200 {"ready":true}`, or `503` with a reason: not full, and the author's checks pass |
 * | `POST` `invoke` | `invoke-result`: one outcome per job, keyed by id |
 * | `POST` `cancel`, `ping`, `health`, `status` | `cancel-result`, `pong`, `health-result`, `status-result` |
 *
 * **Every `POST` is verified as a `request`** before its body is parsed, and
 * every answer to an authenticated request is signed as a `response`. A
 * request that fails verification is answered 401 with the problem code and
 * no signature, so a caller without the key never obtains a signature over
 * bytes it chose. Only request envelopes are accepted: a response's `op`
 * (a captured `invoke-result` re-signed as a request) is `UNSUPPORTED_OP`.
 *
 * **A job's failure is never an HTTP error.** It is a `fail` outcome inside
 * a 200; only transport problems (signature, size, protocol, op, a malformed
 * message) are HTTP statuses.
 *
 * Browser-safe: Web APIs (`Request`, `Response`, `crypto`, `TextDecoder`,
 * timers) and the protocol core only. The host injects `node:crypto` through
 * {@link createRemoteExecutorWith}, which is internal.
 */

import type { HmacSha256 } from "../mac";
import type {
  CancelEnvelope,
  HandshakeEnvelope,
  HealthEnvelope,
  InvokeEnvelope,
  PingEnvelope,
  RemoteAttemptStatus,
  RemoteCapacity,
  RemoteCancelledJob,
  RemoteInvokeJob,
  RemoteJobRef,
  RemoteOutcome,
  RemoteQueueRef,
  RemoteRejectedOutcome,
  RemoteRetainedOutcome,
  StatusEnvelope,
} from "../types";
import type { StreamFormat } from "../protocol/http-stream";
import type { AttemptEvent, SettledOutcome, TimeLimit } from "./attempt";
import type { Signer } from "./http";
import type {
  ExecutorDial,
  ExecutorSessionCore,
  LiveExecutorSession,
  ResumableSession,
} from "./session";
import type {
  ExecutorSession,
  ExecutorSessionIO,
  RemoteExecutor,
  RemoteExecutorReadiness,
  RemoteExecutorOptions,
  RemoteExecutorRecord,
  RemoteExecutorStore,
  RemoteExecutorTarget,
  RemoteJobHandler,
  RemoteRunContext,
  RemoteRunHandler,
} from "./types";
import {
  ConfigError,
  readContextValue,
  RemoteMessageTooLargeError,
} from "../../shared/errors";
import {
  MIN_SECRET_KEY_BYTES,
  REMOTE_HEADERS,
  WORKER_PROTOCOL_VERSION,
} from "../constants";
import { subtleHmacSha256, toHex, utf8 } from "../mac";
import {
  negotiateStream,
  NDJSON_CONTENT_TYPE,
  REATTACH_QUERY,
  reattachSignedBase,
  SSE_CONTENT_TYPE,
  STREAM_HEADERS,
} from "../protocol/http-stream";
import { SESSION_OPEN, SESSION_QUERY } from "../protocol/sse-session";
import { createRemoteNonceCache } from "../nonce";
import { parseRemoteRequest } from "../schemas";
import { keysOf, REMOTE_ID_PATTERN, verifyEnvelopeWith } from "../signing";
import { runAttempt, withoutLogs } from "./attempt";
import {
  allPass,
  createCanaryHandler,
  createHealthRunner,
  REMOTE_CANARY_JOB,
} from "./canary";
import { answer, problem, readBounded } from "./http";
import {
  acceptExecutorSession,
  createExecutorDial,
  OutcomeRetention,
} from "./session";
import type { ExecutorDialer } from "./dial";
import { resetToken } from "../protocol/datagram";
import { DIAL_EXECUTOR } from "./dial";
import { createSseSessionHost } from "./sse";
import { VERIFY_UPGRADE } from "./upgrade";
import type { UpgradeVerdict } from "./upgrade";
import { StreamLog, StreamRegistry } from "./stream";
import {
  createRemoteExecutorStore,
  remoteExecutorStoreCapacity,
} from "./store";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { isJsonObject, readJsonClone } from "../json";
import { parseJson } from "@bunnery/contract";

/** Defaults for the options that have one. */
const DEFAULTS = {
  maxBatch: 1,
  maxDurationMs: 300_000,
  maxBodyBytes: 1_048_576,
  maxConcurrency: 64,
  idempotencyTtl: 600_000,
  heartbeatMs: 5_000,
  resumeBufferBytes: 4_194_304,
  resultRetentionMs: 600_000,
} as const;

/** The longest timer a runtime keeps without firing at once: 2³¹ − 1 ms. */
const MAX_TIMER_MS = 2_147_483_647;
/** How long a `BUSY` or `DUPLICATE_RUNNING` rejection asks the gateway to wait, in ms. */
const RETRY_AFTER_MS = 1_000;
/** How long past its time a `running` record outlives a crashed instance, in ms. */
const RUNNING_GRACE_MS = 1_000;
/** What the executor calls itself in the handshake. */
const SDK = "@bunnery/jobs/remote";
/** The protocol versions this executor speaks. */
const PROTOCOLS = [WORKER_PROTOCOL_VERSION];
/** {@link PROTOCOLS}, to ask whether a peer's number is one of them. */
const PROTOCOL_SET: ReadonlySet<number> = new Set(PROTOCOLS);
/**
 * The longest a streamed invoke waits between `heartbeat`s, in ms, whatever
 * `heartbeatMs` says: inside Bun's default 10 s idle timeout (checked about
 * every 4 s), and the idle limits of common proxies, so a quiet job never
 * looks like a dead connection.
 */
const STREAM_HEARTBEAT_CAP_MS = 8_000;
/** How long `drain()` waits for running attempts by default, in ms. */
const DRAIN_GRACE_MS = 30_000;

/** What a streamed invoke hears of one of its jobs while it runs. */
interface JobWatch {
  /** The attempt has started here, or `duplicate`: this delivery joined one already running. */
  started: (duplicate: boolean) => void;
  /** A progress value or a log line the handler made. */
  event: (event: AttemptEvent) => void;
  /**
   * Carries one of a run's own messages to the gateway: `true` once handed
   * over. Only a session has it. Throws `RemoteMessageTooLargeError` over
   * the session's frame limit.
   */
  message?: (data: JsonValue) => boolean;
}

/** The messages `runner.send()` sent to one run here, until its handler listens. */
interface RunInbox {
  /** The handler's listeners. */
  readonly listeners: Set<(data: JsonValue) => void>;
  /** What arrived before the first listener, oldest first. */
  readonly pending: JsonValue[];
}

/** A whole-number option, checked, or its default. */
function integer(
  options: RemoteExecutorOptions,
  name: keyof typeof DEFAULTS,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  const value = options[name] ?? DEFAULTS[name];
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new ConfigError(
      `createRemoteExecutor(): ${name} must be a whole number from ${minimum} to ${maximum}`,
      { [name]: value },
    );
  }
  return value;
}

/** The secret's keys, after checking each is a string of at least 32 bytes. */
function checkSecret(secret: RemoteExecutorOptions["secret"]): string[] {
  const list = typeof secret === "string" ? [secret] : secret;
  if (!Array.isArray(list) || list.length === 0) {
    throw new ConfigError(
      "createRemoteExecutor(): secret must be a string or a non-empty list of them",
    );
  }
  return list.map((key, index) => {
    if (typeof key !== "string" || utf8(key).length < MIN_SECRET_KEY_BYTES) {
      throw new ConfigError(
        `createRemoteExecutor(): every key of secret must be a string of at least ${MIN_SECRET_KEY_BYTES} bytes`,
        { index },
      );
    }
    return key;
  });
}

/** Checks that an option, when given, is an object with these methods. */
function checkMethods<TValue>(
  name: string,
  value: TValue,
  methods: string[],
): void {
  if (
    value !== undefined &&
    (value === null ||
      typeof value !== "object" ||
      methods.some(
        (method) => typeof Reflect.get(value, method) !== "function",
      ))
  ) {
    throw new ConfigError(
      `createRemoteExecutor(): ${name} must be an object with ${methods.join(", ")}`,
    );
  }
}

/** The handlers, after checking each is a function and none takes the canary's name. */
function checkHandlers(
  handlers: RemoteExecutorOptions["handlers"],
): Map<string, RemoteJobHandler> {
  if (handlers === null || typeof handlers !== "object") {
    throw new ConfigError(
      "createRemoteExecutor(): handlers must be an object of job name to function",
    );
  }
  const out = new Map<string, RemoteJobHandler>();
  for (const [name, handler] of Object.entries(handlers)) {
    if (name === REMOTE_CANARY_JOB) {
      throw new ConfigError(
        `createRemoteExecutor(): "${REMOTE_CANARY_JOB}" is reserved for the built-in canary`,
      );
    }
    if (name.length === 0 || typeof handler !== "function") {
      throw new ConfigError(
        "createRemoteExecutor(): every handler must be a function under a non-empty name",
        { name: readContextValue(name) },
      );
    }
    out.set(name, handler);
  }
  return out;
}

/**
 * A `target`'s names, each mapped to its `run`, after checking the target's
 * shape: the same table `handlers` builds, so every later step of the
 * executor is the same either way.
 */
function checkTarget(
  target: RemoteExecutorOptions["target"],
): Map<string, RemoteJobHandler> {
  if (
    target === null ||
    typeof target !== "object" ||
    typeof target.run !== "function"
  ) {
    throw new ConfigError(
      "createRemoteExecutor(): target must be { names, run }, as remoteExecutorTarget() builds",
    );
  }
  const { names, run } = target;
  if (!Array.isArray(names) || names.length === 0) {
    throw new ConfigError(
      "createRemoteExecutor(): target.names must be a non-empty list of job names",
    );
  }
  // Called unbound, through one closure: a target written as a class keeps
  // its `this`, and the table holds the same function under every name.
  const handler: RemoteJobHandler = (job, ctx) => run.call(target, job, ctx);
  const out = new Map<string, RemoteJobHandler>();
  for (const name of names) {
    if (name === REMOTE_CANARY_JOB) {
      throw new ConfigError(
        `createRemoteExecutor(): "${REMOTE_CANARY_JOB}" is reserved for the built-in canary`,
      );
    }
    if (typeof name !== "string" || name.length === 0) {
      throw new ConfigError(
        "createRemoteExecutor(): every name in target.names must be a non-empty string",
        { name: readContextValue(name) },
      );
    }
    out.set(name, handler);
  }
  return out;
}

/** The run handlers, by runner id, after checking each is a function. */
function checkRuns(
  runs: RemoteExecutorOptions["runs"],
): Map<string, RemoteRunHandler> {
  if (runs === null || typeof runs !== "object" || Array.isArray(runs)) {
    throw new ConfigError(
      "createRemoteExecutor(): runs must be an object of runner id to function",
    );
  }
  const out = new Map<string, RemoteRunHandler>();
  for (const [id, handler] of Object.entries(runs)) {
    if (id.length === 0 || typeof handler !== "function") {
      throw new ConfigError(
        "createRemoteExecutor(): every run handler must be a function under a non-empty runner id",
        { runner: id },
      );
    }
    out.set(id, handler);
  }
  return out;
}

/** What runs each job name: `handlers`, or a `target`, never both. */
function checkRunners(
  options: RemoteExecutorOptions,
): Map<string, RemoteJobHandler> {
  if (options.target === undefined) {
    // `runs` alone is an executor of runs only: it runs no job name.
    return options.handlers === undefined && options.runs !== undefined
      ? new Map<string, RemoteJobHandler>()
      : checkHandlers(options.handlers);
  }
  if (options.runs !== undefined) {
    throw new ConfigError(
      "createRemoteExecutor(): give runs or target, not both: a target runs jobs, and a runner's runs run in this process",
    );
  }
  if (options.handlers !== undefined) {
    throw new ConfigError(
      "createRemoteExecutor(): give handlers or target, not both: a target runs every job it names, and a name may run in one place only",
    );
  }
  return checkTarget(options.target);
}

/** A fence's parts: `<lockToken>:<claimedAt>`. `undefined` when it does not have that shape. */
function parseFence(fence: string): { token: string; at: number } | undefined {
  const colon = fence.lastIndexOf(":");
  const at = fence.slice(colon + 1);
  return colon > 0 && /^\d{1,16}$/.test(at)
    ? { token: fence.slice(0, colon), at: Number(at) }
    : undefined;
}

/**
 * Orders two fences by their claim time: negative when `a` is the older
 * claim. `undefined` when they cannot be ordered — either is not
 * `<lockToken>:<claimedAt>`, or two different claims share one instant —
 * in which case neither is refused.
 */
export function compareFences(a: string, b: string): number | undefined {
  if (a === b) {
    return 0;
  }
  const left = parseFence(a);
  const right = parseFence(b);
  if (left === undefined || right === undefined || left.at === right.at) {
    return undefined;
  }
  return left.at - right.at;
}

/** A result for a job that is not run now, with a code. Never burns an attempt. */
function rejected(
  job: RemoteInvokeJob,
  code: RemoteRejectedOutcome["code"],
  retryAfterMs?: number,
): RemoteRejectedOutcome {
  return {
    op: "rejected",
    job: job.id,
    attempt: job.attempt,
    fence: job.fence,
    code,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
}

/** An outcome without its job and attempt, as it is remembered. */
function retain(outcome: SettledOutcome): RemoteRetainedOutcome {
  const { job: _job, attempt: _attempt, ...rest } = outcome;
  return rest;
}

/**
 * What the handshake reports in `runtime` and `sdk` when a runtime adapter
 * built the executor: the adapter's name and version. Internal: only
 * `defineRuntimeAdapter` passes it.
 */
export interface ExecutorIdentity {
  /** Reported as `runtime`, in place of `navigator.userAgent`. */
  readonly runtime?: string;
  /** Reported as `sdk`, in place of this package's. */
  readonly sdk?: string;
  /**
   * `false` on a platform that buffers each response whole: the handshake
   * then lists neither `progress-stream` nor `stream-resume`, and an invoke
   * asking for a stream is answered whole.
   */
  readonly streaming?: boolean;
}

/** The runtime this runs on, from `navigator.userAgent` where there is one. */
function detectRuntime(): string | undefined {
  const agent =
    "navigator" in globalThis ? globalThis.navigator.userAgent : undefined;
  return typeof agent === "string" && agent.length > 0 ? agent : undefined;
}

/** The last path segment, ignoring trailing slashes. */
function lastSegment(request: Request): string {
  let path: string;
  try {
    path = new URL(request.url).pathname;
  } catch {
    return "";
  }
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** The stream a re-attach `GET` names (`?stream=`), or `null` for any other `GET`. */
function streamOf(request: Request): string | null {
  let value: string | null;
  try {
    value = new URL(request.url).searchParams.get(REATTACH_QUERY);
  } catch {
    return null;
  }
  return value === null ? null : value;
}

/**
 * The session a `POST` names (`?session=`), or `null` for any other `POST`.
 * The URL is parsed only when its text names the query at all, so an
 * ordinary `POST` costs one substring search.
 */
function sessionOf(request: Request): string | null {
  if (!request.url.includes(`${SESSION_QUERY}=`)) {
    return null;
  }
  try {
    return new URL(request.url).searchParams.get(SESSION_QUERY);
  } catch {
    return null;
  }
}

/** A `bun-jobs-id` worth echoing: one that matches `REMOTE_ID_PATTERN`. */
function echoableId(value: string | null | undefined): string | null {
  return typeof value === "string" && REMOTE_ID_PATTERN.test(value)
    ? value
    : null;
}

/**
 * One attempt's identity across queues: the namespace, the queue, the job id
 * and the attempt. A job id is unique only within its queue, so the job id
 * and the attempt alone would let two queues' attempts collide.
 */
function attemptId(
  queue: RemoteQueueRef,
  job: string,
  attempt: number,
): string {
  return JSON.stringify([queue.ns, queue.queue, job, attempt]);
}

/**
 * The in-memory store an executor builds when given none: sized for every
 * record written in one TTL at one attempt per slot per second
 * (`remoteExecutorStoreCapacity`), and warning through `onLog` when it
 * forgets records before they expire.
 */
function ownStore(
  maxConcurrency: number,
  idempotencyTtl: number,
  log: (level: "warn", message: string, fields: JsonObject) => void,
): RemoteExecutorStore {
  const capacity = remoteExecutorStoreCapacity(maxConcurrency, idempotencyTtl);
  return createRemoteExecutorStore({
    max: capacity,
    onEvict: (evicted) =>
      log(
        "warn",
        `The remote executor's in-memory store evicted ${evicted} unexpired record(s): attempts redelivered within idempotencyTtl may run twice, and stale claims may no longer be refused. Give the executor a larger or persistent store.`,
        { evicted, capacity, idempotencyTtl, maxConcurrency },
      ),
  });
}

/** The boundaries an executor may declare. */
const BOUNDARIES: ReadonlySet<string> = new Set([
  "none",
  "container",
  "gvisor",
  "microvm",
  "vm",
]);

/** The egress values an executor may declare. */
const EGRESSES: ReadonlySet<string> = new Set(["none", "restricted", "open"]);

/** Whether `value` is one of the declarable boundaries. */
function isBoundary(
  value: unknown,
): value is NonNullable<RemoteExecutorOptions["isolation"]>["boundary"] {
  return typeof value === "string" && BOUNDARIES.has(value);
}

/** Whether `value` is one of the declarable egress values. */
function isEgress(
  value: unknown,
): value is NonNullable<RemoteExecutorOptions["isolation"]>["egress"] {
  return typeof value === "string" && EGRESSES.has(value);
}

/**
 * `isolation`, checked and copied: `undefined` when it is not given.
 *
 * @throws {ConfigError} for a value of the wrong shape.
 */
function checkIsolation(
  value: unknown,
): RemoteExecutorOptions["isolation"] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(
      "createRemoteExecutor(): isolation must be { boundary, perJob, egress }",
    );
  }
  for (const key of Object.keys(value)) {
    if (key !== "boundary" && key !== "perJob" && key !== "egress") {
      throw new ConfigError(
        `createRemoteExecutor(): isolation has an unknown key "${key}": it takes boundary, perJob and egress`,
      );
    }
  }
  const boundary = "boundary" in value ? value.boundary : undefined;
  const perJob = "perJob" in value ? value.perJob : undefined;
  const egress = "egress" in value ? value.egress : undefined;
  if (!isBoundary(boundary)) {
    throw new ConfigError(
      `createRemoteExecutor(): isolation.boundary must be one of ${[...BOUNDARIES].join(", ")}`,
    );
  }
  if (typeof perJob !== "boolean") {
    throw new ConfigError(
      "createRemoteExecutor(): isolation.perJob must be true or false",
    );
  }
  if (!isEgress(egress)) {
    throw new ConfigError(
      `createRemoteExecutor(): isolation.egress must be one of ${[...EGRESSES].join(", ")}`,
    );
  }
  return Object.freeze({ boundary, perJob, egress });
}

/** An answer to `HEAD`: the `GET` answer's status and headers, no body. */
function headless(response: Response): Response {
  return new Response(null, {
    status: response.status,
    headers: response.headers,
  });
}

/**
 * {@link createRemoteExecutor} through a given MAC: the seam the Bun host
 * injects `node:crypto` through. Internal.
 */
export function createRemoteExecutorWith(
  mac: HmacSha256,
  options: RemoteExecutorOptions,
  identity: ExecutorIdentity = {},
): RemoteExecutor {
  if (options === null || typeof options !== "object") {
    throw new ConfigError("createRemoteExecutor() takes an options object");
  }
  const handlers = checkRunners(options);
  const runs =
    options.runs === undefined
      ? new Map<string, RemoteRunHandler>()
      : checkRuns(options.runs);
  const keys = checkSecret(options.secret);
  const maxBatch = integer(options, "maxBatch", 1);
  const maxDurationMs = integer(options, "maxDurationMs", 1, MAX_TIMER_MS);
  const maxBodyBytes = integer(options, "maxBodyBytes", 1);
  const maxConcurrency = integer(options, "maxConcurrency", 1);
  const idempotencyTtl = integer(options, "idempotencyTtl", 0);
  const heartbeatMs = integer(options, "heartbeatMs", 1_000, 60_000);
  const resumeBufferBytes = integer(
    options,
    "resumeBufferBytes",
    65_536,
    268_435_456,
  );
  const resultRetentionMs = integer(
    options,
    "resultRetentionMs",
    1_000,
    86_400_000,
  );
  const streamHeartbeatMs = Math.min(heartbeatMs, STREAM_HEARTBEAT_CAP_MS);
  if (options.name !== undefined && typeof options.name !== "string") {
    throw new ConfigError("createRemoteExecutor(): name must be a string");
  }
  const isolation = checkIsolation(options.isolation);
  checkMethods("store", options.store, ["get", "set", "update"]);
  checkMethods("nonces", options.nonces, ["remember"]);
  if (options.onLog !== undefined && typeof options.onLog !== "function") {
    throw new ConfigError("createRemoteExecutor(): onLog must be a function");
  }
  if (
    options.health !== undefined &&
    (options.health === null ||
      typeof options.health !== "object" ||
      (options.health.check !== undefined &&
        typeof options.health.check !== "function"))
  ) {
    throw new ConfigError(
      "createRemoteExecutor(): health must be { check?: () => checks }",
    );
  }

  const log = (
    level: Parameters<NonNullable<RemoteExecutorOptions["onLog"]>>[0],
    message: string,
    fields?: JsonObject,
  ): void => {
    try {
      options.onLog?.(level, message, fields);
    } catch {
      // The author's logger failing must not fail the attempt.
    }
  };

  const secret = [...keys];
  const nonces = options.nonces ?? createRemoteNonceCache();
  /** `null` when idempotency is off: nothing is remembered, nothing is fenced. */
  const store: RemoteExecutorStore | null =
    idempotencyTtl > 0
      ? (options.store ?? ownStore(maxConcurrency, idempotencyTtl, log))
      : null;
  const instance = crypto.randomUUID();
  const runChecks = createHealthRunner(options.health);
  const canary = createCanaryHandler(runChecks);
  const runtime = identity.runtime ?? detectRuntime();
  const sdk = identity.sdk ?? SDK;
  const names = [...handlers.keys()];
  const advertised = handlers.has("*") ? ["*"] : names;
  /** The runner ids advertised, or `undefined` when this executor runs no runs. */
  const runners =
    runs.size === 0 ? undefined : runs.has("*") ? ["*"] : [...runs.keys()];
  const features: Record<string, string> = {
    ...(runners === undefined ? {} : { run: "v1" }),
    cancel: "v1",
    health: "v1",
    canary: "v1",
    "replay-protection": "v1",
    ...(identity.streaming === false
      ? {}
      : {
          "progress-stream": "v1",
          "stream-resume": "v1",
          "sse-session": "v1",
        }),
    ...(store === null
      ? {}
      : { idempotency: "v1", fencing: "v1", "attempt-status": "v1" }),
  };
  let secretHash: Promise<string> | undefined;

  /** Slots held by attempts whose handler has not yet returned. */
  let inFlight = 0;
  /** Whether `drain()` has been called: no new attempts from now on. */
  let draining = false;
  /** Called each time a slot is released, for `drain()` to wait on. */
  let onRelease: (() => void) | undefined;
  /** The sessions being served, for `drain()`. */
  const sessions = new Set<LiveExecutorSession>();
  /** The sessions a `hello` may resume, by session id. */
  const resumable = new Map<string, ResumableSession>();
  /** Outcomes no session delivered, by attempt, for `status`: kept `resultRetentionMs`. */
  const undelivered = new OutcomeRetention(resultRetentionMs);
  /** Attempts in progress here, by idempotency key: a redelivery joins the first. */
  const inProgress = new Map<string, Promise<RemoteOutcome>>();
  /** The controller of every attempt whose handler is running here, by job and attempt. */
  const controllers = new Map<string, AbortController>();
  /** Who hears each running attempt's progress and logs, by job and attempt: the streams carrying it. */
  const watchers = new Map<string, Set<JobWatch>>();
  /** The streamed invokes retained for re-attachment. */
  const streams = new StreamRegistry();
  /** Each running run's messages from the gateway, by job and attempt. */
  const inboxes = new Map<string, RunInbox>();
  /** Runner ids already warned about for a message no session could carry. */
  const unsent = new Set<string>();
  /** The key frames are MAC'd with: the secret's first. */
  const frameKey = keysOf(keys)[0];

  const capacity = (): RemoteCapacity => ({
    inFlight,
    max: maxConcurrency,
    accepting: !draining && inFlight < maxConcurrency,
  });

  /** Takes a slot, or answers `null` when all are taken; the release is idempotent. */
  const reserve = (): (() => void) | null => {
    if (inFlight >= maxConcurrency) {
      return null;
    }
    inFlight++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        inFlight--;
        onRelease?.();
      }
    };
  };

  /** Which limit bounds an attempt, and how long it has. */
  const budgetOf = (
    envelope: InvokeEnvelope,
    job: RemoteInvokeJob,
  ): { ms: number; limit: TimeLimit } => {
    let budget: { ms: number; limit: TimeLimit } = {
      ms: maxDurationMs,
      limit: "maxDurationMs",
    };
    if (
      job.timeoutMs !== undefined &&
      job.timeoutMs > 0 &&
      job.timeoutMs < budget.ms
    ) {
      budget = { ms: job.timeoutMs, limit: "timeoutMs" };
    }
    // The gateway's clock is authoritative: what remains is its deadline less
    // its own now, never this machine's clock.
    const remaining = envelope.deadlineAt - envelope.now;
    if (remaining < budget.ms) {
      budget = { ms: Math.max(0, remaining), limit: "deadlineAt" };
    }
    return budget;
  };

  /** Runs a job in a slot already reserved; the slot is freed when the handler returns. */
  const execute = (
    envelope: InvokeEnvelope,
    job: RemoteInvokeJob,
    handler: RemoteJobHandler,
    release: () => void,
    watch?: JobWatch,
  ): Promise<SettledOutcome> => {
    const controller = new AbortController();
    const ref = attemptId(
      { ns: envelope.namespace, queue: envelope.queue },
      job.id,
      job.attempt,
    );
    controllers.set(ref, controller);
    const heard = new Set<JobWatch>(watch === undefined ? [] : [watch]);
    watchers.set(ref, heard);
    const inbox: RunInbox | undefined =
      envelope.kind === "run"
        ? { listeners: new Set(), pending: [] }
        : undefined;
    if (inbox !== undefined) {
      inboxes.set(ref, inbox);
    }
    watch?.started(false);
    const run = runAttempt({
      envelope,
      job,
      handler,
      budget: budgetOf(envelope, job),
      controller,
      onLog: log,
      onEvent: (event) => {
        for (const listener of heard) {
          listener.event(event);
        }
      },
    });
    void run.outcome.then(() => {
      if (watchers.get(ref) === heard) {
        watchers.delete(ref);
      }
      if (inbox !== undefined && inboxes.get(ref) === inbox) {
        inboxes.delete(ref);
      }
    });
    void run.finished.then(() => {
      release();
      if (controllers.get(ref) === controller) {
        controllers.delete(ref);
      }
    });
    return run.outcome;
  };

  /**
   * One job with the store: fence it, join or answer a redelivery, then run
   * it and remember the outcome. `release` is the slot reserved for it.
   */
  const runRemembered = async (
    store: RemoteExecutorStore,
    envelope: InvokeEnvelope,
    job: RemoteInvokeJob,
    handler: RemoteJobHandler,
    release: () => void,
    watch?: JobWatch,
  ): Promise<RemoteOutcome> => {
    const now = Date.now();
    const fenceKey = `f:${JSON.stringify([envelope.namespace, envelope.queue, job.id])}`;
    const attemptKey = `a:${job.idempotencyKey}`;
    const aliasKey = `s:${attemptId({ ns: envelope.namespace, queue: envelope.queue }, job.id, job.attempt)}`;
    const runningUntil = now + budgetOf(envelope, job).ms + RUNNING_GRACE_MS;
    let before: RemoteExecutorRecord | undefined;
    try {
      // Fencing: refuse a claim older than one already seen for this job.
      let stale = false;
      await store.update(
        fenceKey,
        (current) => {
          const order =
            current?.kind === "fence"
              ? compareFences(job.fence, current.fence)
              : undefined;
          stale = order !== undefined && order < 0;
          // A fence this executor cannot order against the stored one (two
          // claims at one instant) is let through, and never replaces it.
          return stale || (current?.kind === "fence" && order === undefined)
            ? null
            : {
                record: { kind: "fence", fence: job.fence },
                expiresAt: now + idempotencyTtl,
              };
        },
        now,
      );
      if (stale) {
        release();
        return rejected(job, "STALE_FENCE");
      }
      // Idempotency: claim the attempt unless it is answered, or running elsewhere.
      before = await store.update(
        attemptKey,
        (current) =>
          current?.kind === "done" ||
          (current?.kind === "running" && current.instance !== instance)
            ? null
            : {
                record: { kind: "running", instance, fence: job.fence },
                expiresAt: runningUntil,
              },
        now,
      );
      if (before?.kind === "done") {
        release();
        return { ...before.outcome, job: job.id, attempt: job.attempt };
      }
      if (before?.kind === "running" && before.instance !== instance) {
        release();
        return rejected(job, "DUPLICATE_RUNNING", RETRY_AFTER_MS);
      }
      await store.set(
        aliasKey,
        { kind: "alias", key: job.idempotencyKey },
        Math.max(runningUntil, now + idempotencyTtl),
        now,
      );
    } catch (error) {
      release();
      log(
        "error",
        "The remote executor's store failed; the job is refused as BUSY",
        {
          job: job.id,
          attempt: job.attempt,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return rejected(job, "BUSY", RETRY_AFTER_MS);
    }

    const outcome = await execute(envelope, job, handler, release, watch);
    const at = Date.now();
    try {
      await store.set(
        attemptKey,
        { kind: "done", outcome: retain(outcome) },
        at + idempotencyTtl,
        at,
      );
      await store.set(
        aliasKey,
        { kind: "alias", key: job.idempotencyKey },
        at + idempotencyTtl,
        at,
      );
    } catch (error) {
      log(
        "error",
        "The remote executor's store failed to remember an outcome",
        {
          job: job.id,
          attempt: job.attempt,
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
    return outcome;
  };

  /**
   * A run's handler as a job handler: the run's context built from its
   * job-shaped entry, its `run` block and the attempt's own context, so a
   * run takes every path a job does. `undefined` when no handler runs it.
   */
  const runAdapter = (
    envelope: InvokeEnvelope,
    job: RemoteInvokeJob,
  ): RemoteJobHandler | undefined => {
    const handler = runs.get(job.name) ?? runs.get("*");
    if (handler === undefined || envelope.run === undefined) {
      return undefined;
    }
    const run = envelope.run;
    const ref = attemptId(
      { ns: envelope.namespace, queue: envelope.queue },
      job.id,
      job.attempt,
    );
    return (remoteJob, ctx) => {
      const context: RemoteRunContext = {
        runId: job.id,
        runnerId: job.name,
        runnerName: run.runnerName,
        namespace: envelope.namespace,
        attempt: job.attempt,
        source: run.source,
        args: job.data,
        startedAt: run.startedAt,
        deadline:
          job.timeoutMs === undefined || job.timeoutMs <= 0
            ? null
            : run.startedAt + job.timeoutMs,
        idempotencyKey: job.idempotencyKey,
        delivery: job.delivery,
        invokeId: envelope.id,
        signal: ctx.signal,
        log: ctx.log,
        progress: async (value) => await remoteJob.updateProgress(value),
        send: (data) => {
          if (ctx.signal.aborted) {
            return false;
          }
          const json = data === undefined ? null : readJsonClone(data);
          if (json === undefined) {
            throw new TypeError(
              "A run's message is not JSON-serialisable, so it cannot be sent",
            );
          }
          for (const watch of watchers.get(ref) ?? []) {
            if (watch.message?.(json) === true) {
              return true;
            }
          }
          if (!unsent.has(job.name)) {
            unsent.add(job.name);
            log(
              "warn",
              `A message from a run of runner "${job.name}" was dropped: only a session carries a run's messages, and this run came over ${watchers.get(ref)?.size ? "a stream" : "a single request"}`,
              { runner: job.name, run: job.id },
            );
          }
          return false;
        },
        onMessage: (listener) => {
          const inbox = inboxes.get(ref);
          if (inbox === undefined) {
            return () => {};
          }
          inbox.listeners.add(listener);
          for (const data of inbox.pending.splice(0)) {
            listener(data);
          }
          return () => {
            inbox.listeners.delete(listener);
          };
        },
      };
      return handler(context);
    };
  };

  /** Hands a message from the gateway to the run it names, if it runs here. */
  const deliverMessage = (ref: RemoteJobRef, data: JsonValue): boolean => {
    const inbox = inboxes.get(attemptId(ref.queue, ref.job, ref.attempt));
    if (inbox === undefined) {
      return false;
    }
    if (inbox.listeners.size === 0) {
      inbox.pending.push(data);
      return true;
    }
    for (const listener of inbox.listeners) {
      try {
        listener(data);
      } catch (error) {
        log("error", "A run's message listener threw", {
          run: ref.job,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return true;
  };

  /** One job of an invoke, to its outcome. */
  const runJob = async (
    envelope: InvokeEnvelope,
    job: RemoteInvokeJob,
    watch?: JobWatch,
  ): Promise<RemoteOutcome> => {
    const isRun = envelope.kind === "run";
    const isCanary = !isRun && job.name === REMOTE_CANARY_JOB;
    const handler = isRun
      ? runAdapter(envelope, job)
      : isCanary
        ? canary
        : (handlers.get(job.name) ?? handlers.get("*"));
    if (handler === undefined) {
      return {
        op: "fail",
        job: job.id,
        attempt: job.attempt,
        fence: job.fence,
        status: "handler-not-found",
        error: {
          name: "HandlerNotFoundError",
          message: isRun
            ? `No run handler for runner "${job.name}" on this executor`
            : `No handler for "${job.name}" on this executor`,
        },
      };
    }
    // A redelivery of an attempt in progress here joins it, holding no slot.
    const key = job.idempotencyKey;
    const joined = store === null || isCanary ? undefined : inProgress.get(key);
    if (joined !== undefined) {
      // A stream joining it hears the rest of its progress and logs.
      const heard =
        watch === undefined
          ? undefined
          : watchers.get(
              attemptId(
                { ns: envelope.namespace, queue: envelope.queue },
                job.id,
                job.attempt,
              ),
            );
      heard?.add(watch!);
      watch?.started(true);
      try {
        // Re-stamped with this request's own job: the key is the gateway's
        // word, and the answer must name the job this request sent.
        const outcome = await joined;
        return { ...outcome, job: job.id, attempt: job.attempt };
      } finally {
        heard?.delete(watch!);
      }
    }
    if (draining) {
      return rejected(job, "DRAINING", 0);
    }
    const release = reserve();
    if (release === null) {
      return rejected(job, "BUSY", RETRY_AFTER_MS);
    }
    // The canary writes nothing durable, so it is neither fenced nor remembered.
    if (store === null || isCanary) {
      return await execute(envelope, job, handler, release, watch);
    }
    const pending = runRemembered(
      store,
      envelope,
      job,
      handler,
      release,
      watch,
    );
    inProgress.set(key, pending);
    try {
      return await pending;
    } finally {
      if (inProgress.get(key) === pending) {
        inProgress.delete(key);
      }
    }
  };

  /** The handshake document: the public one, or the full one for a signed request. */
  const handshake = async (request: Request): Promise<Response> => {
    const header = request.headers.get(REMOTE_HEADERS.signature);
    const id = request.headers.get(REMOTE_HEADERS.id);
    let authenticated: boolean | null = null;
    if (header !== null) {
      const verified = await verifyEnvelopeWith(mac, null, header, {
        direction: "request",
        secret,
        nonces,
        id,
      });
      authenticated = verified.ok;
    }
    const document: HandshakeEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "handshake",
      protocols: PROTOCOLS,
      authenticated,
      maxBatch,
      maxDurationMs,
      now: Date.now(),
    };
    if (authenticated !== true) {
      return await answer(200, document, null);
    }
    secretHash ??= crypto.subtle
      .digest("SHA-256", new Uint8Array(utf8(secret[0])))
      .then((digest) => toHex(new Uint8Array(digest)));
    return await answer(
      200,
      {
        ...document,
        ...(options.name === undefined ? {} : { name: options.name }),
        ...(runtime === undefined ? {} : { runtime }),
        sdk,
        names: advertised,
        ...(runners === undefined ? {} : { runners }),
        maxBodyBytes,
        features,
        secretHash: await secretHash,
      } satisfies HandshakeEnvelope,
      { mac, secret, id: echoableId(id) },
    );
  };

  /** Whether it takes new work now, and why not. */
  const readiness = async (): Promise<RemoteExecutorReadiness> => {
    const slots = { inFlight, max: maxConcurrency };
    if (draining) {
      return { ready: false, reason: "draining", capacity: slots };
    }
    if (inFlight >= maxConcurrency) {
      return { ready: false, reason: "busy", capacity: slots };
    }
    if (!allPass(await runChecks())) {
      return {
        ready: false,
        reason: "checks-failed",
        capacity: { inFlight, max: maxConcurrency },
      };
    }
    return { ready: true, capacity: slots };
  };

  /** `/readyz`: accepting, every author check passing, and not draining. */
  const readyz = async (): Promise<Response> => {
    const ready = await readiness();
    return ready.ready
      ? await answer(200, { ready: true }, null)
      : await answer(503, { ready: false, reason: ready.reason }, null);
  };

  /** What the executor knows of one attempt, for `status`. */
  const statusOf = async (sent: RemoteJobRef): Promise<RemoteAttemptStatus> => {
    // Echo only the fields a ref has, never unknown ones that rode along.
    const ref = {
      queue: { ns: sent.queue.ns, queue: sent.queue.queue },
      job: sent.job,
      attempt: sent.attempt,
    };
    const id = attemptId(ref.queue, ref.job, ref.attempt);
    const unknown: RemoteAttemptStatus = { ...ref, state: "unknown" };
    const kept = undelivered.get(id);
    if (kept !== undefined) {
      return { ...ref, state: "done", outcome: kept };
    }
    if (store !== null) {
      const now = Date.now();
      const alias = await store.get(`s:${id}`, now);
      if (alias?.kind === "alias") {
        const record = await store.get(`a:${alias.key}`, now);
        if (record?.kind === "done") {
          return { ...ref, state: "done", outcome: record.outcome };
        }
        if (record?.kind === "running") {
          return { ...ref, state: "running" };
        }
      }
    }
    return controllers.has(id) ? { ...ref, state: "running" } : unknown;
  };

  /** The headers a stream answers with. */
  const streamHeaders = (format: StreamFormat, signer: Signer): Headers => {
    const headers = new Headers({
      "content-type":
        format === "sse"
          ? `${SSE_CONTENT_TYPE}; charset=utf-8`
          : `${NDJSON_CONTENT_TYPE}; charset=utf-8`,
      ...STREAM_HEADERS,
      [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
    });
    if (signer.id !== null) {
      headers.set(REMOTE_HEADERS.id, signer.id);
    }
    return headers;
  };

  /**
   * Answers an invoke with a stream of frames: `accepted` as each job
   * starts, its `progress` and `log` as they happen, a `heartbeat` every
   * `heartbeatMs` (at most {@link STREAM_HEARTBEAT_CAP_MS}), its `result`, `fail` or `rejected`, then
   * `close` `COMPLETE`. The stream is retained for re-attachment.
   */
  const streamInvoke = (
    envelope: InvokeEnvelope,
    format: StreamFormat,
    signer: Signer,
  ): Response => {
    const stream = new StreamLog({ sid: envelope.id, key: frameKey, mac });
    streams.add(stream);
    // Opened before anything is written, so its first bytes are the opening.
    const body = stream.open(format, 0)!;
    const running = new Map<
      string,
      { job: string; attempt: number; since: number }
    >();
    const beat = setInterval(() => {
      void stream.write({
        op: "heartbeat",
        running: [...running.values()],
        capacity: capacity(),
        at: Date.now(),
      });
    }, streamHeartbeatMs);
    const one = async (job: RemoteInvokeJob, index: number): Promise<void> => {
      let pseq = 0;
      let streamed = false;
      const watch: JobWatch = {
        started: (duplicate) => {
          streamed = true;
          running.set(job.id, {
            job: job.id,
            attempt: job.attempt,
            since: Date.now(),
          });
          void stream.write({
            op: "accepted",
            job: job.id,
            attempt: job.attempt,
            fence: job.fence,
            ...(duplicate ? { duplicate: true } : {}),
            at: Date.now(),
          });
        },
        event: (event) => {
          void stream.write(
            event.kind === "progress"
              ? {
                  op: "progress",
                  job: job.id,
                  attempt: job.attempt,
                  pseq: ++pseq,
                  progress: event.value,
                  at: Date.now(),
                }
              : {
                  op: "log",
                  job: job.id,
                  attempt: job.attempt,
                  level: "info",
                  message: event.line,
                  at: event.at,
                },
          );
        },
      };
      const outcome =
        index < maxBatch
          ? await runJob(envelope, job, watch)
          : rejected(job, "BUSY", 0);
      running.delete(job.id);
      // Lines already sent as frames are not sent twice; an outcome answered
      // from the store, never streamed here, keeps its own.
      await stream.write({
        ...(streamed ? withoutLogs(outcome) : outcome),
        at: Date.now(),
      });
    };
    void (async () => {
      try {
        await Promise.all(envelope.jobs.map(one));
        await stream.write({ op: "close", code: "COMPLETE", at: Date.now() });
      } catch (error) {
        log("error", "The remote executor failed while streaming an invoke", {
          error: error instanceof Error ? error.message : String(error),
          invoke: envelope.id,
        });
        await stream.write({ op: "close", code: "INTERNAL", at: Date.now() });
      } finally {
        clearInterval(beat);
        await stream.end();
      }
    })();
    return new Response(body, {
      status: 200,
      headers: streamHeaders(format, signer),
    });
  };

  /**
   * A re-attach: `GET ?stream=<invoke id>` with `Last-Event-ID`, signed over
   * the stream, the last event id and the request's id. The frames after it
   * as a stream, or `404 ATTEMPT_UNKNOWN` when this process does not hold them.
   */
  const reattach = async (
    request: Request,
    sid: string,
    format: StreamFormat,
  ): Promise<Response> => {
    const id = request.headers.get(REMOTE_HEADERS.id);
    const after = (request.headers.get("last-event-id") ?? "").trim();
    if (id === null || !REMOTE_ID_PATTERN.test(id)) {
      return await problem(
        401,
        "SIGNATURE_MISSING",
        { detail: `A re-attach needs a ${REMOTE_HEADERS.id}` },
        null,
      );
    }
    const verified = await verifyEnvelopeWith(
      mac,
      reattachSignedBase(sid, after, id),
      request.headers.get(REMOTE_HEADERS.signature),
      { direction: "request", secret, nonces },
    );
    if (!verified.ok) {
      return await problem(
        401,
        verified.code,
        {
          detail: verified.detail,
          ...(verified.skewMs === undefined
            ? {}
            : { context: { skewMs: verified.skewMs } }),
        },
        null,
      );
    }
    const signer: Signer = { mac, secret, id: echoableId(id) };
    const seq = after === "" ? 0 : Number(after);
    const held = streams.get(sid);
    const body =
      held !== undefined && /^(?:0|[1-9]\d{0,15})$/.test(after || "0")
        ? held.open(format, seq)
        : null;
    if (body === null) {
      return await problem(
        404,
        "ATTEMPT_UNKNOWN",
        {
          detail:
            "This executor does not hold that stream from there: it ended long ago, ran on another instance, or its frames were dropped",
        },
        signer,
      );
    }
    return new Response(body, {
      status: 200,
      headers: streamHeaders(format, signer),
    });
  };

  /** Aborts the named attempts running here; says which were. */
  const cancelJobs = (
    refs: readonly RemoteJobRef[],
    why?: string,
  ): RemoteCancelledJob[] =>
    refs.map((ref) => {
      const queue = { ns: ref.queue.ns, queue: ref.queue.queue };
      const controller = controllers.get(
        attemptId(queue, ref.job, ref.attempt),
      );
      const cancelled = controller !== undefined && !controller.signal.aborted;
      if (cancelled) {
        const reason = new Error(
          `Cancelled by the gateway${why ? ` (${why})` : ""}`,
        );
        reason.name = "AbortError";
        controller.abort(reason);
      }
      return { queue, job: ref.job, attempt: ref.attempt, cancelled };
    });

  /** Answers an authenticated, parsed request envelope. */
  const dispatch = async (
    envelope:
      | InvokeEnvelope
      | CancelEnvelope
      | PingEnvelope
      | HealthEnvelope
      | StatusEnvelope,
    signer: Signer,
    format: StreamFormat | null,
  ): Promise<Response> => {
    switch (envelope.op) {
      case "invoke": {
        const seen = new Set<string>();
        const issues = envelope.jobs.flatMap((job, index) => {
          if (seen.has(job.id)) {
            return [
              {
                target: "body" as const,
                path: `jobs.${index}.id`,
                message: "A job id may appear once per invoke",
              },
            ];
          }
          seen.add(job.id);
          return [];
        });
        if (envelope.kind === "run" && envelope.jobs.length !== 1) {
          issues.push({
            target: "body" as const,
            path: "jobs",
            message: "A run's invoke carries exactly one run",
          });
        }
        if (envelope.kind === "run" && envelope.run === undefined) {
          issues.push({
            target: "body" as const,
            path: "run",
            message: 'An invoke of kind "run" carries its run',
          });
        }
        if (issues.length > 0) {
          return await problem(400, "VALIDATION", { issues }, signer);
        }
        if (format !== null) {
          return streamInvoke(envelope, format, signer);
        }
        const outcomes = await Promise.all(
          envelope.jobs.map((job, index) =>
            index < maxBatch
              ? runJob(envelope, job)
              : Promise.resolve(rejected(job, "BUSY", 0)),
          ),
        );
        return await answer(
          200,
          {
            v: WORKER_PROTOCOL_VERSION,
            op: "invoke-result",
            id: envelope.id,
            now: Date.now(),
            outcomes,
            capacity: capacity(),
          },
          signer,
        );
      }
      case "cancel": {
        const jobs = cancelJobs(envelope.jobs, envelope.reason);
        return await answer(
          200,
          {
            v: WORKER_PROTOCOL_VERSION,
            op: "cancel-result",
            id: envelope.id,
            jobs,
            at: Date.now(),
          },
          signer,
        );
      }
      case "ping":
        return await answer(
          200,
          {
            v: WORKER_PROTOCOL_VERSION,
            op: "pong",
            id: envelope.id,
            capacity: capacity(),
            at: Date.now(),
          },
          signer,
        );
      case "health": {
        const checks = await runChecks();
        const current = capacity();
        return await answer(
          200,
          {
            v: WORKER_PROTOCOL_VERSION,
            op: "health-result",
            id: envelope.id,
            ok: current.accepting === true && !draining && allPass(checks),
            capacity: current,
            checks,
            at: Date.now(),
          },
          signer,
        );
      }
      case "status":
        return await answer(
          200,
          {
            v: WORKER_PROTOCOL_VERSION,
            op: "status-result",
            id: envelope.id,
            jobs: await Promise.all(envelope.jobs.map(statusOf)),
            at: Date.now(),
          },
          signer,
        );
    }
  };

  /** A `POST`: protocol, size, signature, JSON, schema, then the op. */
  const post = async (request: Request): Promise<Response> => {
    const version = request.headers.get(REMOTE_HEADERS.protocol);
    if (version !== null && !PROTOCOLS.map(String).includes(version.trim())) {
      return await problem(
        400,
        "UNSUPPORTED_PROTOCOL",
        {
          detail: `This executor speaks protocol ${PROTOCOLS.join(", ")}`,
          supported: PROTOCOLS,
        },
        null,
      );
    }
    let raw: Uint8Array;
    try {
      raw = await readBounded(request, maxBodyBytes);
    } catch (error) {
      if (error instanceof RemoteMessageTooLargeError) {
        return await problem(
          413,
          "TOO_LARGE",
          {
            detail: error.message,
            context: { bytes: error.bytes, max: error.max },
          },
          null,
        );
      }
      throw error;
    }
    const verified = await verifyEnvelopeWith(
      mac,
      raw,
      request.headers.get(REMOTE_HEADERS.signature),
      { direction: "request", secret, nonces },
    );
    if (!verified.ok) {
      return await problem(
        401,
        verified.code,
        {
          detail: verified.detail,
          ...(verified.skewMs === undefined
            ? {}
            : { context: { skewMs: verified.skewMs } }),
        },
        null,
      );
    }

    const signer: Signer = {
      mac,
      secret,
      id: echoableId(request.headers.get(REMOTE_HEADERS.id)),
    };
    let value: JsonValue | undefined;
    try {
      value = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch {
      return await problem(
        400,
        "VALIDATION",
        {
          detail: "The body is not UTF-8 JSON",
          issues: [{ target: "body", path: "", message: "Not valid JSON" }],
        },
        signer,
      );
    }
    const body = isJsonObject(value) ? value : undefined;
    const sent = body?.v;
    if (typeof sent === "number" && !PROTOCOL_SET.has(sent)) {
      return await problem(
        400,
        "UNSUPPORTED_PROTOCOL",
        {
          detail: `This executor speaks protocol ${PROTOCOLS.join(", ")}`,
          supported: PROTOCOLS,
        },
        signer,
      );
    }
    const parsed = parseRemoteRequest(value);
    if (!parsed.ok) {
      const [first] = parsed.issues;
      if (
        parsed.issues.length === 1 &&
        first.path === "op" &&
        first.message === "Unsupported op"
      ) {
        const op = body?.op;
        return await problem(
          400,
          "UNSUPPORTED_OP",
          {
            detail: `This executor does not accept ${typeof op === "string" ? `"${op}"` : "a message without an op"}`,
          },
          signer,
        );
      }
      return await problem(
        400,
        "VALIDATION",
        {
          detail: "The message does not match its op's schema",
          issues: parsed.issues.map((issue) => ({
            target: "body" as const,
            path: issue.path,
            message: issue.message,
          })),
        },
        signer,
      );
    }
    const envelope = parsed.value;
    const reply: Signer = {
      ...signer,
      id: echoableId(envelope.id) ?? signer.id,
    };
    try {
      return await dispatch(
        envelope,
        reply,
        identity.streaming === false
          ? null
          : negotiateStream(request.headers.get("accept")),
      );
    } catch (error) {
      // Past authentication, so even this answer is signed.
      log("error", "The remote executor failed to answer a request", {
        error: error instanceof Error ? error.message : String(error),
        op: envelope.op,
      });
      return await problem(
        500,
        "INTERNAL",
        { detail: "The executor failed to answer" },
        reply,
      );
    }
  };

  /** The session core: everything a session needs from this executor. */
  const sessionCore: ExecutorSessionCore = {
    mac,
    keys: keysOf(keys),
    nonces,
    document: () => ({
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(runtime === undefined ? {} : { runtime }),
      sdk,
      names: advertised,
      ...(runners === undefined ? {} : { runners }),
      maxBatch,
      maxDurationMs,
      maxMessageBytes: maxBodyBytes,
      features,
    }),
    capacity,
    ...(isolation === undefined ? {} : { isolation }),
    heartbeatMs,
    draining: () => draining,
    runJob: (envelope, job, watch) => runJob(envelope, job, watch),
    reject: (job, code, retryAfterMs) => rejected(job, code, retryAfterMs),
    cancel: (refs, reason) => cancelJobs(refs, reason),
    message: (ref, data) => deliverMessage(ref, data),
    maxMessageBytes: maxBodyBytes,
    status: (ref) => statusOf(ref),
    resumeBufferBytes,
    resultRetentionMs,
    resumable,
    retain: (ref, outcome) => {
      // A refusal is no outcome to keep: the attempt never ran here.
      if (outcome.op !== "rejected") {
        undelivered.set(
          attemptId(ref.queue, ref.job, ref.attempt),
          retain(outcome),
        );
      }
    },
    release: (ref) =>
      undelivered.delete(attemptId(ref.queue, ref.job, ref.attempt)),
    health: async () => {
      const checks = await runChecks();
      const current = capacity();
      return {
        ok: current.accepting === true && allPass(checks),
        capacity: current,
        checks,
      };
    },
    log: (level, message, fields) => log(level, message, fields),
  };

  /** The `sse` binding's sessions, served by this fetch handler. */
  const sse = createSseSessionHost({
    mac,
    secret,
    nonces,
    maxBodyBytes,
    maxBufferedBytes: resumeBufferBytes,
    retentionMs: resultRetentionMs,
    accept: (io) =>
      acceptExecutorSession(
        sessionCore,
        io,
        (session) => sessions.add(session),
        (session) => sessions.delete(session),
      ),
  });

  const route = async (request: Request): Promise<Response> => {
    const method = request.method.toUpperCase();
    if (method === "GET" || method === "HEAD") {
      const segment = lastSegment(request);
      const sid = streamOf(request);
      const response =
        sid !== null
          ? await reattach(
              request,
              sid,
              negotiateStream(request.headers.get("accept")) ?? "sse",
            )
          : segment === "healthz"
            ? await answer(200, { ok: true }, null)
            : segment === "readyz"
              ? await readyz()
              : await handshake(request);
      return method === "HEAD" ? headless(response) : response;
    }
    if (method !== "POST") {
      return await problem(
        405,
        "UNSUPPORTED_OP",
        {
          detail: "GET answers the handshake; every other operation is a POST",
          headers: { allow: "GET, HEAD, POST" },
        },
        null,
      );
    }
    const session = sessionOf(request);
    if (session !== null) {
      return session === SESSION_OPEN
        ? await sse.open(request)
        : await sse.post(request, session);
    }
    return await post(request);
  };

  const handle = async (request: Request): Promise<Response> => {
    try {
      return await route(request);
    } catch (error) {
      log("error", "The remote executor failed to answer a request", {
        error: error instanceof Error ? error.message : String(error),
      });
      return await problem(
        500,
        "INTERNAL",
        {
          // A configuration mistake is ours to name; anything else stays generic.
          detail:
            error instanceof ConfigError
              ? error.message
              : "The executor failed to answer",
        },
        null,
      );
    }
  };

  /** Stops taking work, waits for what runs (at most `graceMs`), then closes every session. */
  const drain = async (drainOptions?: {
    readonly graceMs?: number;
  }): Promise<void> => {
    const graceMs = drainOptions?.graceMs ?? DRAIN_GRACE_MS;
    if (
      !Number.isSafeInteger(graceMs) ||
      graceMs < 0 ||
      graceMs > MAX_TIMER_MS
    ) {
      throw new ConfigError(
        `drain(): graceMs must be a whole number of ms from 0 to ${MAX_TIMER_MS}`,
      );
    }
    draining = true;
    const deadline = Date.now() + graceMs;
    await Promise.all([...sessions].map((session) => session.drain()));
    if (inFlight > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, graceMs);
        function done(): void {
          clearTimeout(timer);
          onRelease = undefined;
          resolve();
        }
        onRelease = () => {
          if (inFlight === 0) {
            done();
          }
        };
      });
    }
    // What finished in the grace still sends its outcome before the close.
    const left = deadline - Date.now();
    if (left > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.all([...sessions].map((session) => session.idle())),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, left);
        }),
      ]);
      clearTimeout(timer);
    }
    await Promise.all(
      [...sessions].map((session) => session.close({ code: "DRAINING" })),
    );
  };

  /** This executor's id in the hellos it dials with: random per process. */
  const dialId = `x_${crypto.randomUUID()}`;
  const members = {
    acceptSession: (io: ExecutorSessionIO): ExecutorSession =>
      acceptExecutorSession(
        sessionCore,
        io,
        (session) => sessions.add(session),
        (session) => sessions.delete(session),
      ),
    readiness,
    drain,
    // Sessions this executor dials to a listening worker: its hello
    // carries the handshake document, under one id for the process.
    [DIAL_EXECUTOR]: {
      open: (name?: string): ExecutorDial =>
        createExecutorDial(
          sessionCore,
          {
            executor: dialId,
            ...((name ?? options.name) === undefined
              ? {}
              : { name: name ?? options.name }),
          },
          (session) => sessions.add(session),
          (session) => sessions.delete(session),
        ),
      draining: () => draining,
      // Under the first key: the one a rotation adds is tried first.
      resetToken: (connId: Uint8Array) =>
        resetToken(mac, sessionCore.keys[0]!, connId),
      log,
    } satisfies ExecutorDialer,
    [VERIFY_UPGRADE]:
      // The signed GET's check, for a channel opened by an HTTP request (a
      // WebSocket upgrade): its own keys and nonce cache, so a replayed
      // upgrade is refused as a replayed GET is.
      async (request: Request): Promise<UpgradeVerdict> => {
        const verified = await verifyEnvelopeWith(
          mac,
          null,
          request.headers.get(REMOTE_HEADERS.signature),
          {
            direction: "request",
            secret,
            nonces,
            id: request.headers.get(REMOTE_HEADERS.id),
          },
        );
        return verified.ok
          ? { ok: true }
          : { ok: false, code: verified.code, detail: verified.detail };
      },
  };
  const executor: RemoteExecutor = Object.assign(handle, members);
  // Read-only and left out of enumeration, as properties of the function.
  for (const key of Reflect.ownKeys(members)) {
    Object.defineProperty(executor, key, {
      enumerable: false,
      writable: false,
      configurable: false,
    });
  }
  return executor;
}

/**
 * Builds the reference remote executor: a fetch handler,
 * `(request: Request) => Promise<Response>`, that answers the handshake and
 * every unary operation of the remote-worker protocol, verifies every
 * request's signature, signs every answer to an authenticated one,
 * de-duplicates by idempotency key, refuses a stale fence, and runs each job
 * with the handler registered for its name, or in its `target`.
 *
 * Give exactly one of `handlers` (functions, run in this process) and
 * `target` (somewhere else: `remoteExecutorTarget()` from the package root
 * runs a processor file in a fresh container per attempt), and `runs` to run
 * runners' runs (`jobs.remoteRunner()`), beside `handlers` or alone.
 *
 * It imports nothing platform-specific: mount it in `Bun.serve`, a Next.js
 * route, a Cloudflare Worker or anything else that turns a `Request` into a
 * `Response`. Throws `ConfigError` for unusable options.
 *
 * **It must be handed the request unread.** Every signature is over the exact
 * body bytes, so the executor reads the body itself. Mount it where nothing
 * reads the body first: `Bun.serve`'s `fetch` or `routes`, a platform's fetch
 * handler, or a @bunnery/common adapter with body parsing off
 * (`new BunHttpAdapter(port, { request: { parseBody: false } })`, passing
 * `req.request`). A request whose body was already read is answered 500
 * `INTERNAL` naming the cause, never a misleading 401, and so is one rebuilt
 * from a read request, which Bun gives an empty body (oven-sh/bun#44307).
 * A host in front of it decides two things the executor cannot: its own body
 * size cap applies before `maxBodyBytes` does, and it must not decode a
 * `content-encoding`, because the signature covers the bytes as sent.
 *
 * ```ts
 * const executor = createRemoteExecutor({
 *   secret: process.env.BUN_JOBS_SECRET!,
 *   handlers: { "resize-image": async (job) => await resize(job.data) },
 * });
 * Bun.serve({ port: 8080, idleTimeout: 255, fetch: executor });
 * ```
 */
export function createRemoteExecutor(
  options: RemoteExecutorOptions &
    (
      | {
          /** What runs each job name, in this process. */
          handlers: Record<string, RemoteJobHandler>;
          /** Absent: `handlers` and `target` do not mix. */
          target?: undefined;
        }
      | {
          /** Where every job runs instead of in `handlers`. */
          target: RemoteExecutorTarget;
          /** Absent: `handlers` and `target` do not mix. */
          handlers?: undefined;
          /** Absent: a target runs jobs, not runs. */
          runs?: undefined;
        }
      | {
          /** What runs each runner's runs, in this process. */
          runs: Record<string, RemoteRunHandler>;
          /** Absent: `runs` and `target` do not mix. */
          target?: undefined;
        }
    ),
): RemoteExecutor {
  return createRemoteExecutorWith(subtleHmacSha256, options);
}
