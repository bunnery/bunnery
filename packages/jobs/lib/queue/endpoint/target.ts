/**
 * The `"endpoint"` target: a worker whose attempts run on a remote executor,
 * one signed request per attempt, carried by an execute facet: the built-in
 * `https` one for a plain `url` (the `http` binding), or a provider's. The
 * executor answers once at the end (`http`), or with a stream of verified
 * frames as the job runs (`http-stream`, `./stream.ts`).
 *
 * The worker keeps the claim and the lease: it claims the job, renews the
 * lease on its own timer for the whole call, and records the outcome with
 * the driver calls it makes for any target. The remote executor only runs
 * the handler, and needs no credential to reach the store.
 *
 * Bun only: it signs with `node:crypto`. The protocol core it builds on
 * (`lib/remote/`) is the browser-safe one an executor bundles.
 */

import type { JobRecord } from "../../drivers/index";
import type { ConfiguredProvider } from "../../provider/define";
import type { ExecuteFacet } from "../../provider/execute";
import type {
  HandshakeEnvelope,
  InvokeEnvelope,
  RemoteAttemptStatus,
  RemoteOutcome,
  StatusEnvelope,
} from "../../remote/types";
import type { Logger } from "../../shared/logger";
import type { RunProgress } from "../../shared/progress";
import type { WorkerTargetInfo } from "../../shared/workers";
import type {
  WorkerTargetAttempt,
  WorkerTargetExecutor,
} from "../workerTarget";
import type { TransportFailure } from "./transport";
import type { StreamFormat } from "../../remote/protocol/http-stream";
import type { StreamJob } from "./stream";
import type { SerializedError } from "@bunnery/common";
import { Buffer } from "node:buffer";
import { deserializeError } from "@bunnery/common";
import {
  REMOTE_HEADERS,
  WORKER_PROTOCOL_VERSION,
} from "../../remote/constants";
import { executeReadiness } from "../../provider/configure";
import { CONFIGURED_PROVIDER } from "../../provider/define";
import { REMOTE_CANARY_JOB } from "../../remote/executor/canary";
import { nodeHmacSha256 } from "../../remote/host/mac";
import {
  REATTACH_QUERY,
  reattachSignedBase,
  STREAM_ACCEPT,
  streamFormatOf,
} from "../../remote/protocol/http-stream";
import { parseRemoteResponse } from "../../remote/schemas";
import {
  keysOf,
  signEnvelopeWith,
  verifyEnvelopeWith,
} from "../../remote/signing";
import {
  ConfigError,
  HandlerNotFoundError,
  RemoteAttemptLostError,
  RemoteEndpointError,
  RemoteMessageTooLargeError,
  UnrecoverableJobError,
} from "../../shared/errors";
import { EndpointTransport, TransportFailed } from "./transport";
import { heldTogether, readInvokeStream, TextFrameWindow } from "./stream";

/**
 * A remote executor: each attempt is one signed request to it, answered by
 * the executor's outcome for the job. Reached over HTTPS at `url`, or
 * through a `provider`'s execute facet.
 *
 * Built by `jobs.remoteWorker(queue, endpoint)` or `new RemoteWorker(…)`,
 * which need no processor: the executor's handlers run the jobs. Serve one
 * with `createRemoteExecutor()` from `@bunnery/jobs/remote`, or any
 * implementation of the same protocol.
 */
export interface RemoteEndpointTarget {
  /** Marks the variant: the attempts run on a remote executor. */
  kind: "endpoint";
  /**
   * Where the executor is: `https://worker.example.com/jobs`. `http:` only to
   * a loopback address (`localhost`, `127.0.0.1`, `[::1]`), for tests and a
   * sidecar on the same machine. No credentials in the URL: put a platform's
   * own authentication in `headers`.
   *
   * Required unless `provider` finds the endpoint itself (its facet has
   * `locate()`); then it must not be given.
   */
  url?: string;
  /**
   * A configured provider with an execute facet, which carries every request
   * to the executor: `httpsExecute({ url })` from
   * `@bunnery/jobs/providers/https`, or a plugin's. The worker still signs
   * each request and verifies each answer; the provider only moves them.
   * Unset, `url` is reached over HTTPS.
   */
  provider?: ConfiguredProvider & {
    /** The execute facet that carries the requests. */
    readonly execute: ExecuteFacet;
  };
  /**
   * The shared secret every request is signed with and every answer verified
   * against, the same value the executor is given. Read it from the
   * environment; never commit one.
   *
   * An array rotates keys: requests are signed with the first, and an answer
   * signed with any of them verifies. Rotate by prepending, deploy, then drop
   * the old one.
   */
  secret: string | string[];
  /**
   * How long one invoke may take before the worker gives up waiting for its
   * answer, in milliseconds. Defaults to the executor's own `maxDurationMs`,
   * as its handshake states it. Transport retries of the attempt share it.
   *
   * It is not bounded by `lockDuration`: the worker renews the lease for the
   * whole call. The job's own `timeout` still bounds the attempt, so the
   * effective bound is the smaller of the two. A job whose `timeout` is
   * longer than the executor's `maxDurationMs` is refused when it is
   * claimed, since the executor would cut it short.
   */
  timeout?: number;
  /**
   * How many attempts may be in flight to this endpoint at once. Defaults to
   * the worker's `concurrency`. Lower it when the endpoint's own concurrency
   * is the scarce resource, a serverless platform's reserved concurrency,
   * say.
   */
  maxInFlight?: number;
  /**
   * How many attempts to send in one invoke. Defaults to `1`, one job per
   * request. Above that, attempts that are ready together (within
   * `batchWindow`) share one signed request, and the executor answers one
   * outcome per job: fewer calls on a platform billed per invocation. Capped
   * by the executor's own `maxBatch`, as its handshake states it.
   */
  batch?: number;
  /**
   * How long to wait for a batch to fill, in ms, once its first attempt is
   * ready. Defaults to `0`: whatever is ready in the same turn goes together.
   * Ignored when `batch` is `1`.
   */
  batchWindow?: number;
  /** Timing of the attempts' liveness. */
  heartbeat?: RemoteHeartbeatOptions;
  /**
   * How the executor answers. Unset, it streams (`"http-stream"`: progress,
   * logs and a confirmation that the job started arrive as the job runs)
   * when its handshake says it can and nothing between the two holds a
   * streamed answer back; otherwise each attempt is answered once, at its
   * end (`"http"`).
   *
   * `"http"` never streams. `"http-stream"` always does: an executor that
   * cannot is refused (the worker waits, as for any executor it cannot use),
   * and a path found to buffer is reported but not given up on.
   */
  binding?: "http" | "http-stream";
  /** TLS for reaching the executor. Unset, the system's trust store and the URL's host are used. */
  tls?: RemoteTlsOptions;
  /**
   * The job names this endpoint runs. Unset, the worker asks the executor
   * (its handshake) and trusts the answer for `introspectTtl`. A job whose
   * name is not among them fails at once with `HandlerNotFoundError`, which
   * is not retried.
   */
  names?: string[];
  /** How long the executor's handshake is trusted before it is asked again, in ms. Defaults to `60_000`. */
  introspectTtl?: number;
  /**
   * Extra headers on every request: a platform's own authentication, a trace
   * header. The protocol's own headers (`bun-jobs-protocol`,
   * `bun-jobs-signature`, `bun-jobs-id`) and `content-type` cannot be set
   * here.
   */
  headers?: Record<string, string>;
  /**
   * How a failed transport is retried before the attempt is failed: a
   * connect error, a server error (`5xx`), a `429`, an answer that could not
   * be read. A transport retry is not a job attempt: `attemptsMade` does not
   * move and the idempotency key is unchanged, so an executor that already
   * ran the job answers from its record instead of running it again.
   */
  transportRetry?: {
    /** Tries in all, the first included. Defaults to `3`. */
    attempts?: number;
    /** The longest wait between two tries, in ms. Defaults to `5_000`. */
    maxDelay?: number;
  };
}

/** TLS settings for reaching a remote executor. */
export interface RemoteTlsOptions {
  /** PEM certificate(s) to trust instead of the system's store: a private CA, or a self-signed executor. */
  ca?: string | string[];
  /** The name the executor's certificate is checked against. Defaults to the URL's host. */
  serverName?: string;
  /** PEM client certificate, for an executor that requires mutual TLS. Needs `key`. */
  cert?: string;
  /** PEM private key for `cert`. Read it from the environment or a secret store; never commit one. */
  key?: string;
}

/** Liveness timing for a remote target. */
export interface RemoteHeartbeatOptions {
  /**
   * How long to wait for the executor to confirm it has started an attempt,
   * in ms, before the request is abandoned and sent again (the same
   * idempotency key, so a run that did start is joined rather than
   * repeated). Defaults to `5_000`.
   *
   * Over `http`, an answer comes only when the job ends, so the worker asks
   * the executor's `status` once this time has passed with no answer. That
   * needs an executor with a `store` (it advertises `attempt-status`);
   * without one there is no check, and only `timeout` ends a request that
   * never reached a handler. Behind a load balancer, give the executors a
   * shared store, or `status` may be answered by an instance that never saw
   * the attempt.
   */
  acceptTimeoutMs?: number;
}

/** An `"endpoint"` target after validation, with its defaults. Internal. */
export interface ResolvedEndpointTarget {
  /** The executor's URL, parsed, when the target gave one. */
  url: URL | undefined;
  /** The origin alone, as the record shows it, when the target gave a URL. */
  origin: string | undefined;
  /** The provider carrying the requests, when the target gave one. */
  provider:
    | (ConfiguredProvider & {
        /** Its execute facet. */
        readonly execute: ExecuteFacet;
      })
    | undefined;
  /** The secret, as a rotation list. */
  secret: readonly string[];
  /** The invoke timeout, or `undefined` for the executor's `maxDurationMs`. */
  timeout: number | undefined;
  /** The in-flight bound, or `undefined` for the worker's concurrency. */
  maxInFlight: number | undefined;
  /** Attempts per invoke, before the executor's `maxBatch`. */
  batch: number;
  /** How long a batch waits to fill, in ms. */
  batchWindow: number;
  /** How long an attempt may go unconfirmed, in ms. */
  acceptTimeoutMs: number;
  /** The configured names, or `undefined` to ask the executor. */
  names: readonly string[] | undefined;
  /** How long a handshake is trusted, in ms. */
  introspectTtl: number;
  /** The extra headers, lower-cased names. */
  headers: Readonly<Record<string, string>>;
  /** Tries per send, the first included. */
  attempts: number;
  /** The longest wait between two tries, in ms. */
  maxDelay: number;
  /** The binding asked for, or `undefined` to let the handshake and the probe decide. */
  binding: "http" | "http-stream" | undefined;
  /** What `fetch` is given as `tls`, or `undefined` for its defaults. */
  tls: Readonly<RemoteTlsOptions> | undefined;
}

/**
 * The processor a `RemoteWorker` hands its worker: never called, since the
 * executor's handlers run the jobs. Its identity is what lets an
 * `"endpoint"` target refuse any other processor. Internal.
 */
export const REMOTE_PROCESSOR = (): never => {
  throw new Error("An endpoint worker's processor is never called");
};

/** The keys an `"endpoint"` target takes, beside `kind`. */
const ENDPOINT_KEYS: ReadonlySet<string> = new Set([
  "url",
  "provider",
  "secret",
  "timeout",
  "maxInFlight",
  "batch",
  "batchWindow",
  "heartbeat",
  "names",
  "introspectTtl",
  "headers",
  "transportRetry",
  "binding",
  "tls",
]);

/** The keys `tls` takes. */
const TLS_KEYS: ReadonlySet<string> = new Set([
  "ca",
  "serverName",
  "cert",
  "key",
]);

/** Checks a target's `tls`, or a `ConfigError` naming what is wrong. */
function tlsOf(value: unknown): RemoteTlsOptions | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(
      'target { kind: "endpoint" } tls must be { ca?, serverName?, cert?, key? }',
      { target: "endpoint" },
    );
  }
  const tls = value as Record<string, unknown>;
  const out: RemoteTlsOptions = {};
  for (const [key, entry] of Object.entries(tls)) {
    if (entry === undefined) {
      continue;
    }
    if (!TLS_KEYS.has(key)) {
      throw new ConfigError(
        `target { kind: "endpoint" } tls does not take ${key}: it takes ${[...TLS_KEYS].join(", ")}`,
        { target: "endpoint", key },
      );
    }
    const ok =
      key === "ca"
        ? (typeof entry === "string" && entry.length > 0) ||
          (Array.isArray(entry) &&
            entry.length > 0 &&
            entry.every((item) => typeof item === "string" && item.length > 0))
        : typeof entry === "string" && entry.length > 0;
    if (!ok) {
      throw new ConfigError(
        `target { kind: "endpoint" } tls.${key} must be ${key === "ca" ? "a PEM string or a list of them" : "a non-empty string"}`,
        { target: "endpoint", key },
      );
    }
    (out as Record<string, unknown>)[key] = Array.isArray(entry)
      ? [...(entry as string[])]
      : entry;
  }
  if ((out.cert === undefined) !== (out.key === undefined)) {
    throw new ConfigError(
      'target { kind: "endpoint" } tls.cert and tls.key go together: a client certificate needs its key',
      { target: "endpoint" },
    );
  }
  return Object.keys(out).length === 0 ? undefined : Object.freeze(out);
}

/** Headers a caller may not set: the protocol's own, and the body's type. */
const RESERVED_HEADERS: ReadonlySet<string> = new Set([
  REMOTE_HEADERS.protocol,
  REMOTE_HEADERS.signature,
  REMOTE_HEADERS.id,
  "content-type",
  "content-length",
]);

/** Host names `http:` is accepted for. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** A positive whole number of milliseconds or a count, or a `ConfigError` naming it. */
function positive(value: unknown, key: string, min = 1): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    throw new ConfigError(
      `target { kind: "endpoint" } ${key} must be a whole number of at least ${min}, not ${String(value)}`,
      { target: "endpoint", [key]: value },
    );
  }
  return value;
}

/** The largest `batch` a target takes, as an override of it may set. */
const MAX_BATCH = 1_000;

/** A value at most `max`, or a `ConfigError` naming it. */
function bounded(value: number, key: string, max: number): number {
  if (value > max) {
    throw new ConfigError(
      `target { kind: "endpoint" } ${key} must be at most ${max}, not ${value}`,
      { target: "endpoint", [key]: value },
    );
  }
  return value;
}

/** A target's `url`, parsed and checked, without its fragment. */
function endpointUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length === 0) {
    throw new ConfigError(
      'target { kind: "endpoint" } needs a url: the remote executor\'s address, e.g. "https://worker.example.com/jobs"',
      { target: "endpoint" },
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(
      `target { kind: "endpoint" } url is not a URL: ${JSON.stringify(value)}`,
      { target: "endpoint" },
    );
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(
      `target { kind: "endpoint" } url must be https: (or http: to a loopback address), not ${url.protocol}`,
      { target: "endpoint", protocol: url.protocol },
    );
  }
  if (url.protocol === "http:" && !LOOPBACK.test(url.hostname)) {
    throw new ConfigError(
      `target { kind: "endpoint" } url must be https: unless it is a loopback address: http: would send every job's data unencrypted to ${url.host}`,
      { target: "endpoint", host: url.host },
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError(
      'target { kind: "endpoint" } url must not carry credentials: put a platform\'s own authentication in headers',
      { target: "endpoint" },
    );
  }
  url.hash = "";
  return url;
}

/**
 * Validates an `"endpoint"` target and fills its defaults. Throws a
 * `ConfigError` for a bad value, before the worker has any side effects.
 */
export function resolveEndpointTarget(value: unknown): ResolvedEndpointTarget {
  const target = value as Partial<RemoteEndpointTarget> &
    Record<string, unknown>;
  for (const [key, entry] of Object.entries(target)) {
    if (key !== "kind" && entry !== undefined && !ENDPOINT_KEYS.has(key)) {
      throw new ConfigError(
        `target { kind: "endpoint" } does not take ${key}: it takes ${[...ENDPOINT_KEYS].join(", ")}`,
        { target: "endpoint", key },
      );
    }
  }

  const provider = target.provider;
  if (
    provider !== undefined &&
    (typeof provider !== "object" ||
      provider === null ||
      (provider as { [CONFIGURED_PROVIDER]?: unknown })[CONFIGURED_PROVIDER] !==
        true ||
      typeof provider.execute !== "object" ||
      provider.execute === null)
  ) {
    throw new ConfigError(
      'target { kind: "endpoint" } provider must be a configured provider with an execute facet, e.g. httpsExecute({ url }) from "@bunnery/jobs/providers/https"',
      { target: "endpoint" },
    );
  }
  // Known now unless the provider's config is still validating; then the
  // first attempt checks the same, and opens the breaker on a mismatch.
  const settled =
    provider === undefined
      ? undefined
      : executeReadiness(provider.execute).settled();
  const locates = settled?.locate !== undefined;
  if (provider !== undefined && locates && target.url !== undefined) {
    throw new ConfigError(
      `target { kind: "endpoint" } takes a url or a provider that finds the endpoint itself, not both: ${provider.provider.name} locates it`,
      { target: "endpoint", provider: provider.provider.name },
    );
  }
  if (
    target.url === undefined &&
    (provider === undefined || (settled !== undefined && !locates))
  ) {
    throw new ConfigError(
      provider === undefined
        ? 'target { kind: "endpoint" } needs a url: the remote executor\'s address, e.g. "https://worker.example.com/jobs"'
        : `target { kind: "endpoint" } needs a url: its provider ${provider.provider.name} does not find the endpoint itself`,
      { target: "endpoint" },
    );
  }
  const url = target.url === undefined ? undefined : endpointUrl(target.url);

  const secrets =
    typeof target.secret === "string"
      ? [target.secret]
      : Array.isArray(target.secret)
        ? [...target.secret]
        : undefined;
  if (secrets === undefined) {
    throw new ConfigError(
      'target { kind: "endpoint" } needs a secret: the key the executor shares, as a string or a rotation list',
      { target: "endpoint" },
    );
  }
  // The signing core's own checks, so a bad key is refused here and not on
  // the first attempt.
  keysOf(secrets);

  let names: string[] | undefined;
  if (target.names !== undefined) {
    if (
      !Array.isArray(target.names) ||
      target.names.some((name) => typeof name !== "string" || name.length === 0)
    ) {
      throw new ConfigError(
        'target { kind: "endpoint" } names must be a list of job names (or ["*"] for any)',
        { target: "endpoint" },
      );
    }
    names = [...target.names];
  }

  const headers: Record<string, string> = {};
  if (target.headers !== undefined) {
    if (
      target.headers === null ||
      typeof target.headers !== "object" ||
      Array.isArray(target.headers)
    ) {
      throw new ConfigError(
        'target { kind: "endpoint" } headers must be an object of header names and values',
        { target: "endpoint" },
      );
    }
    for (const [name, entry] of Object.entries(target.headers)) {
      const lower = name.toLowerCase();
      if (RESERVED_HEADERS.has(lower)) {
        throw new ConfigError(
          `target { kind: "endpoint" } headers cannot set ${lower}: the worker writes it`,
          { target: "endpoint", header: lower },
        );
      }
      if (typeof entry !== "string") {
        throw new ConfigError(
          `target { kind: "endpoint" } header ${lower} must be a string`,
          { target: "endpoint", header: lower },
        );
      }
      headers[lower] = entry;
    }
  }

  const heartbeat = target.heartbeat;
  if (
    heartbeat !== undefined &&
    (heartbeat === null ||
      typeof heartbeat !== "object" ||
      Array.isArray(heartbeat))
  ) {
    throw new ConfigError(
      'target { kind: "endpoint" } heartbeat must be { acceptTimeoutMs? }',
      { target: "endpoint" },
    );
  }
  for (const key of Object.keys(heartbeat ?? {})) {
    if (
      key !== "acceptTimeoutMs" &&
      (heartbeat as Record<string, unknown>)[key] !== undefined
    ) {
      throw new ConfigError(
        `target { kind: "endpoint" } heartbeat does not take ${key}: it takes acceptTimeoutMs`,
        { target: "endpoint", key },
      );
    }
  }

  const retry = target.transportRetry;
  if (
    retry !== undefined &&
    (retry === null || typeof retry !== "object" || Array.isArray(retry))
  ) {
    throw new ConfigError(
      'target { kind: "endpoint" } transportRetry must be { attempts?, maxDelay? }',
      { target: "endpoint" },
    );
  }

  if (
    target.binding !== undefined &&
    target.binding !== "http" &&
    target.binding !== "http-stream"
  ) {
    throw new ConfigError(
      `target { kind: "endpoint" } binding must be "http" or "http-stream", not ${JSON.stringify(target.binding)}`,
      { target: "endpoint", binding: target.binding },
    );
  }

  return {
    url,
    origin: url?.origin,
    provider,
    secret: secrets,
    binding: target.binding,
    tls: tlsOf(target.tls),
    timeout:
      target.timeout === undefined
        ? undefined
        : positive(target.timeout, "timeout"),
    maxInFlight:
      target.maxInFlight === undefined
        ? undefined
        : positive(target.maxInFlight, "maxInFlight"),
    batch:
      target.batch === undefined
        ? 1
        : bounded(positive(target.batch, "batch"), "batch", MAX_BATCH),
    batchWindow:
      target.batchWindow === undefined
        ? 0
        : positive(target.batchWindow, "batchWindow", 0),
    acceptTimeoutMs:
      heartbeat?.acceptTimeoutMs === undefined
        ? 5_000
        : positive(heartbeat.acceptTimeoutMs, "heartbeat.acceptTimeoutMs"),
    names,
    introspectTtl:
      target.introspectTtl === undefined
        ? 60_000
        : positive(target.introspectTtl, "introspectTtl", 0),
    headers,
    attempts:
      retry?.attempts === undefined
        ? 3
        : positive(retry.attempts, "transportRetry.attempts"),
    maxDelay:
      retry?.maxDelay === undefined
        ? 5_000
        : positive(retry.maxDelay, "transportRetry.maxDelay", 0),
  };
}

/** The protocol versions this worker speaks. */
const PROTOCOLS: readonly number[] = [WORKER_PROTOCOL_VERSION];
/** Transport failures in a row that open the breaker. */
const BREAKER_THRESHOLD = 5;
/** The first wait before the breaker's probe, in ms; it doubles to {@link BREAKER_MAX_COOLDOWN}. */
const BREAKER_COOLDOWN = 1_000;
/** The longest wait between two of the breaker's probes, in ms. */
const BREAKER_MAX_COOLDOWN = 30_000;
/** The first transport backoff, in ms; it doubles per try, up to `maxDelay`. */
const RETRY_BASE = 100;
/** The largest answer read from an executor, in bytes. */
const MAX_ANSWER_BYTES = 64 * 1024 * 1024;
/** How long a best-effort `cancel` or a `status` question may take, in ms. */
const SIDE_TIMEOUT = 2_000;
/** How long the buffering probe's canary may take, in ms. */
const CANARY_TIMEOUT = 10_000;

/** An outcome that settles the attempt: a result or a failure. */
type SettledOutcome = Exclude<RemoteOutcome, { op: "rejected" }>;

/** What the worker keeps of a verified handshake. */
interface Handshake {
  /** The protocol both sides speak. */
  protocol: number;
  /** The executor's display name. */
  name: string | undefined;
  /** The runtime it reported. */
  runtime: string | undefined;
  /** The names it runs, or `undefined` when it listed none. */
  names: readonly string[] | undefined;
  /** The most jobs one invoke may carry there. */
  maxBatch: number;
  /** The longest one invoke may run there, in ms. */
  maxDurationMs: number;
  /** The largest request body it accepts, in bytes. */
  maxBodyBytes: number;
  /** Whether it advertised `cancel`. */
  cancel: boolean;
  /** Whether it advertised `attempt-status`: it can say what became of an attempt. */
  status: boolean;
  /** Whether it advertised `progress-stream`: it can answer an invoke with a stream. */
  stream: boolean;
  /** Whether it advertised `stream-resume`: a cut stream can be asked for again. */
  resume: boolean;
  /** Whether it advertised `canary`: it runs the probe's synthetic job. */
  canary: boolean;
  /** When it was received, on this clock. */
  at: number;
}

/**
 * How one try at the endpoint ended, short of an outcome: what the attempt
 * does next. `refused` opens the breaker, since no retry can fix it.
 */
type TryFailure =
  | {
      /** Retry the send; counts toward the breaker unless `busy`. */
      kind: "retry";
      /** The status, or `null` for none. */
      status: number | null;
      /** The answer's problem code. */
      problem?: string;
      /** What went wrong. */
      reason: string;
      /** An overloaded executor: waited on, never counted. */
      busy?: boolean;
      /** The executor's own wait before a retry, in ms. */
      retryAfterMs?: number;
      /** The transport error, if one was thrown. */
      cause?: unknown;
      /**
       * What the executor said of the attempt when asked after a lost
       * answer: `running` (send again, to join it) or `unknown`. Absent when
       * it could not be asked.
       */
      state?: "running" | "unknown";
    }
  | {
      /** The endpoint refused in a way no retry fixes: open the breaker and wait. */
      kind: "refused";
      /** The status, or `null` for none. */
      status: number | null;
      /** The answer's problem code. */
      problem?: string;
      /** What went wrong, for the alert. */
      reason: string;
    };

/** How one delivery of an attempt ended. */
type Delivered = (
  | {
      /** The executor settled the attempt. */
      kind: "outcome";
      /** Its outcome. */
      outcome: SettledOutcome;
    }
  | {
      /** The executor turned the job away; it was not run. */
      kind: "rejected";
      /** Why, a problem code. */
      code: string;
      /** The executor's own wait before sending again, in ms. */
      retryAfterMs?: number;
    }
  | TryFailure
) & {
  /** Whether the executor confirmed, during this delivery, that it had started the attempt. */
  accepted?: boolean;
};

/** One delivery of an attempt, alone or in a batch. */
interface Delivery {
  /** The attempt. */
  readonly attempt: WorkerTargetAttempt;
  /** Which send of the attempt this is, 1-based. */
  readonly delivery: number;
  /** When the worker stops waiting for it, epoch ms. */
  readonly deadline: number;
  /** The handshake it is sent under. */
  readonly handshake: Handshake;
  /** Whether it has ended: answered, failed or abandoned by its attempt. */
  done: boolean;
  /** Whether the executor has confirmed it started it. */
  accepted: boolean;
  /** The request carrying it, once one does. */
  request: InFlight | undefined;
  /** Ends it with how it went. */
  finish: (result: Delivered) => void;
  /** Ends it with an error for its attempt. */
  fail: (error: unknown) => void;
}

/** One invoke in flight, and the deliveries it carries. */
interface InFlight {
  /** Aborts the request, once none of its deliveries waits for it. */
  readonly controller: AbortController;
  /** Its deliveries, one per job. */
  readonly deliveries: readonly Delivery[];
}

/** The breaker's state while it is open. */
interface OpenBreaker {
  /** When the next probe may run, epoch ms. */
  until: number;
  /** The wait before the next probe, doubling. */
  cooldown: number;
  /** Why it opened, for the log. */
  reason: string;
}

/** The three endpoint settings an override may replace. Internal. */
export interface EndpointConfigValues {
  /** Attempts in flight to the endpoint at once. */
  endpointMaxInFlight?: number;
  /** Attempts per invoke, before the executor's `maxBatch`. */
  endpointBatch?: number;
  /** How long one invoke may take, in ms. */
  endpointTimeout?: number;
}

/** A transport error made to read as a sentence. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** An id for one request: unique per request, transport retries included. */
function requestId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
}

/**
 * An aborted signal's reason, unchanged. The worker's signals abort with an
 * error (a timeout, a lost lock, a closing worker), which an attempt rethrows
 * as it was given, so the worker can tell them apart.
 */
function reasonOf(signal: AbortSignal): Error {
  return signal.reason as Error;
}

/** Waits `ms`, or rejects with the signal's reason when it aborts first. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(reasonOf(signal));
  }
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(reasonOf(signal));
    };
    timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Reads an answer's body, at most {@link MAX_ANSWER_BYTES}. */
async function readAnswer(response: Response): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_ANSWER_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new RemoteMessageTooLargeError(Number(declared), MAX_ANSWER_BYTES);
  }
  if (response.body === null) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = (await reader.read()) as {
      done: boolean;
      value?: Uint8Array;
    };
    if (done || value === undefined) {
      break;
    }
    length += value.byteLength;
    if (length > MAX_ANSWER_BYTES) {
      await reader.cancel().catch(() => {});
      throw new RemoteMessageTooLargeError(null, MAX_ANSWER_BYTES);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(
    chunks.length === 1 ? chunks[0] : Buffer.concat(chunks),
  );
}

/** The problem code of a problem body, when it is one. */
function problemOf(text: string): string | undefined {
  try {
    const value = JSON.parse(text) as { code?: unknown } | null;
    return typeof value?.code === "string" ? value.code : undefined;
  } catch {
    return undefined;
  }
}

/** A `Retry-After` header as ms, when it is a number of seconds. */
function retryAfter(response: Response): number | undefined {
  const value = response.headers.get("retry-after");
  return value !== null && /^\d+$/.test(value.trim())
    ? Number(value.trim()) * 1000
    : undefined;
}

/** A job's own timeout, when it has one. */
function fenceOf(record: JobRecord): string {
  return `${record.lockToken ?? ""}:${record.processedOn ?? 0}`;
}

/** A job's timeout, when it has a positive one. */
function jobTimeoutOf(record: JobRecord): number | undefined {
  return typeof record.opts.timeout === "number" && record.opts.timeout > 0
    ? record.opts.timeout
    : undefined;
}

/** What the worker tells its executor about itself. */
export interface EndpointWorker {
  /** The namespace the worker consumes from. */
  namespace: string;
  /** The queue it consumes. */
  queue: string;
  /** Its incarnation id. */
  workerId: string;
  /** Its stable key. */
  workerKey: string;
  /** Its logger. */
  logger: Logger;
}

/**
 * Runs a worker's attempts on a remote executor over the `http` binding.
 * Internal: users reach it as `RemoteWorker` or `{ kind: "endpoint" }`.
 *
 * Per attempt: the handshake (cached), then a signed `invoke` carrying the
 * job, alone or in a batch with others ready at the same time, its answer
 * verified before anything in it is believed, then the outcome applied
 * through the attempt's own `Job`.
 *
 * Everything short of an outcome is handled inside the claim, so it costs
 * the job no attempt:
 * - a transport failure is sent again with the same idempotency key;
 * - a job the executor turns away (busy, draining, running elsewhere) waits
 *   and is sent again;
 * - after a lost answer, an executor that keeps outcomes is asked what became
 *   of the attempt first: a finished one settles from its record, a running
 *   one is joined;
 * - a refusal no retry can fix (a wrong key, a missing route, a wrong method,
 *   an unsupported protocol) opens the breaker: no attempt is sent and none
 *   fails while it is open, until a probe succeeds.
 *
 * Only an attempt the executor confirmed and then lost fails as
 * `RemoteAttemptLostError`, which counts.
 */
export class RemoteTarget implements WorkerTargetExecutor {
  /** The executor's name, as the record and logs show it. */
  readonly name = "endpoint";
  /** The validated target. */
  readonly #target: ResolvedEndpointTarget;
  /** The worker, for the envelope and the log. */
  readonly #worker: EndpointWorker;
  /** The last verified handshake. */
  #handshake: Handshake | undefined;
  /** A handshake in progress, shared by the attempts that need it. */
  #handshaking: Promise<Handshake> | undefined;
  /** Transport failures in a row. */
  #failures = 0;
  /** When the last verified answer arrived, epoch ms. */
  #lastSeenAt = 0;
  /** The breaker, while it is open. */
  #open: OpenBreaker | undefined;
  /** The breaker's probe in progress, shared by the attempts waiting on it. */
  #probing: Promise<void> | undefined;
  /**
   * The open breaker's reason, from its alert until an invoke is answered
   * again. A handshake can pass while invokes are still refused (a route
   * that answers GET alone), so the probe closing the breaker does not end
   * the outage: one alert covers it, and its cooldown keeps doubling.
   */
  #outage: { reason: string; cooldown: number } | undefined;
  /** Attempts in flight to the endpoint, for `maxInFlight`. */
  #inFlight = 0;
  /** Attempts waiting for a slot under `maxInFlight`. */
  readonly #slots: (() => void)[] = [];
  /** Deliveries waiting for their batch to be sent. */
  #queued: Delivery[] = [];
  /** The timer that sends a batch at the end of its window. */
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  /** The settings an override replaces, from the worker's control. */
  #override: EndpointConfigValues = {};
  /** Aborted by `close()`, so nothing waits on a closed worker. */
  readonly #closed = new AbortController();
  /** The execute facet the requests go through, and the endpoint they go to. */
  readonly #transport: EndpointTransport;
  /** The secret's keys as bytes, for the frames' MACs. */
  readonly #keys: Uint8Array[];
  /**
   * What the buffering probe found: `true` when something on the way held a
   * stream's frames back, `false` when they arrived live, `undefined` until
   * it has run.
   */
  #buffered: boolean | undefined;
  /** The handshake the last probe ran under, by its time. */
  #probedAt = 0;
  /** A probe in progress, shared. */
  #streamProbe: Promise<void> | undefined;

  constructor(
    /** The validated target. */
    target: ResolvedEndpointTarget,
    /** The worker it serves. */
    worker: EndpointWorker,
  ) {
    this.#target = target;
    this.#worker = worker;
    this.#keys = keysOf(target.secret);
    this.#transport = new EndpointTransport(
      target.url,
      target.provider,
      worker.logger,
      target.tls,
    );
  }

  /** The endpoint as messages name it: its label or origin, once known. */
  get #origin(): string {
    return this.#transport.name();
  }

  /** The record's `endpoint`: the label or origin once known. */
  endpoint(): string | undefined {
    return this.#transport.label();
  }

  /** The record's `remote` block: absent until the executor has answered once. */
  info(): WorkerTargetInfo["remote"] {
    const handshake = this.#handshake;
    if (handshake === undefined) {
      return undefined;
    }
    const names = this.#target.names ?? handshake.names;
    return {
      binding: this.#bindingOf(handshake),
      ...(handshake.name === undefined ? {} : { name: handshake.name }),
      protocol: handshake.protocol,
      ...(handshake.runtime === undefined
        ? {}
        : { runtime: handshake.runtime }),
      ...(names === undefined ? {} : { names: [...names] }),
      lastSeenAt: this.#lastSeenAt,
      failures: this.#failures,
    };
  }

  /**
   * The endpoint settings as the code gave them. `endpointMaxInFlight`
   * follows the worker's `concurrency` when the target sets none, and
   * `endpointTimeout` the executor's `maxDurationMs` (absent until its first
   * handshake).
   */
  codeConfig(concurrency: number): EndpointConfigValues {
    const timeout = this.#target.timeout ?? this.#handshake?.maxDurationMs;
    return {
      endpointMaxInFlight: this.#target.maxInFlight ?? concurrency,
      endpointBatch: this.#target.batch,
      ...(timeout === undefined ? {} : { endpointTimeout: timeout }),
    };
  }

  /** The endpoint settings whose code value was derived rather than given. */
  derivedConfig(): (keyof EndpointConfigValues)[] {
    return [
      ...(this.#target.maxInFlight === undefined
        ? (["endpointMaxInFlight"] as const)
        : []),
      ...(this.#target.timeout === undefined
        ? (["endpointTimeout"] as const)
        : []),
    ];
  }

  /** The endpoint settings in force, an override's over the code's. */
  liveConfig(concurrency: number): EndpointConfigValues {
    return { ...this.codeConfig(concurrency), ...this.#override };
  }

  /**
   * Puts an override's endpoint settings in force, in place: the next send
   * uses them, and attempts waiting for a slot go through at once when the
   * bound rises. A key left out returns to the code's value.
   */
  configure(values: EndpointConfigValues): void {
    this.#override = {
      ...(values.endpointMaxInFlight === undefined
        ? {}
        : { endpointMaxInFlight: values.endpointMaxInFlight }),
      ...(values.endpointBatch === undefined
        ? {}
        : { endpointBatch: values.endpointBatch }),
      ...(values.endpointTimeout === undefined
        ? {}
        : { endpointTimeout: values.endpointTimeout }),
    };
    this.#grant();
  }

  /** Runs one attempt on the executor. */
  async run(attempt: WorkerTargetAttempt): Promise<unknown> {
    const signal = AbortSignal.any([
      attempt.context.signal,
      this.#closed.signal,
    ]);
    await this.#acquire(signal);
    try {
      return await this.#attempt(attempt, signal);
    } finally {
      this.#release();
    }
  }

  /** Stops every wait; in-flight requests are aborted by their attempts. */
  close(): void {
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    this.#closed.abort(new Error("The endpoint target is closed"));
  }

  /** The in-flight bound in force, or `undefined` for none beyond the worker's. */
  #maxInFlight(): number | undefined {
    const max = this.#override.endpointMaxInFlight ?? this.#target.maxInFlight;
    // Held under the platform's cap when its transport declares one.
    const cap = this.#transport.maxConcurrency();
    return cap === undefined ? max : Math.min(max ?? cap, cap);
  }

  /** The invoke timeout in force, or `undefined` for the executor's `maxDurationMs`. */
  #timeout(): number | undefined {
    return this.#override.endpointTimeout ?? this.#target.timeout;
  }

  /** How many jobs one invoke carries now, under the executor's cap. */
  #batchSize(handshake: Handshake): number {
    return Math.max(
      1,
      Math.min(
        this.#override.endpointBatch ?? this.#target.batch,
        handshake.maxBatch,
      ),
    );
  }

  /** The wait before send `n` (1-based) of a series, jittered, up to `maxDelay`. */
  #backoff(n: number): number {
    return Math.min(
      this.#target.maxDelay,
      RETRY_BASE * 2 ** Math.max(0, n - 1) * (0.5 + Math.random()),
    );
  }

  /** One attempt: the handshake, the checks, then sends until an outcome. */
  async #attempt(
    attempt: WorkerTargetAttempt,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { record } = attempt;
    let handshake = await this.#ready(signal);

    if (
      !this.#runs(handshake, record.name) &&
      this.#target.names === undefined
    ) {
      // The cache may predate a deploy that added the name: ask once more.
      handshake = await this.#ready(signal, true);
    }
    if (!this.#runs(handshake, record.name)) {
      throw new HandlerNotFoundError(
        record.name,
        `The remote executor at ${this.#origin} has no handler for "${record.name}"`,
        { endpoint: this.#origin },
      );
    }
    const jobTimeout = record.opts.timeout;
    if (
      typeof jobTimeout === "number" &&
      jobTimeout > 0 &&
      jobTimeout > handshake.maxDurationMs
    ) {
      throw new UnrecoverableJobError(
        `Job ${record.id} ("${record.name}") has a ${jobTimeout}ms timeout, longer than the ${handshake.maxDurationMs}ms the remote executor at ${this.#origin} lets one invoke run`,
        {
          endpoint: this.#origin,
          timeout: jobTimeout,
          maxDurationMs: handshake.maxDurationMs,
        },
      );
    }

    let delivery = 0;
    // Whether the executor has confirmed it started this attempt: from then
    // on, an executor that no longer knows it has lost it.
    let accepted = false;
    for (;;) {
      handshake = await this.#ready(signal);
      await this.#probeIfDue(handshake, signal);
      const budget = this.#timeout() ?? handshake.maxDurationMs;
      const started = Date.now();
      let last: TryFailure | undefined;
      // Transport tries used, and waits asked for by a busy executor.
      let tries = 0;
      let waits = 0;
      let pause = 0;

      for (;;) {
        if (pause > 0) {
          if (Date.now() + pause >= started + budget) {
            break;
          }
          await wait(pause, signal);
          pause = 0;
        }
        const remaining = started + budget - Date.now();
        if (remaining <= 0) {
          break;
        }
        delivery += 1;
        const sent = await this.#deliver(
          attempt,
          handshake,
          delivery,
          remaining,
          signal,
        );
        accepted ||= sent.accepted === true;

        if (sent.kind === "outcome") {
          return await this.#apply(attempt, sent.outcome);
        }
        if (sent.kind === "rejected") {
          this.#refusedJob(record, sent.code, handshake);
          waits += 1;
          last = {
            kind: "retry",
            status: 200,
            problem: sent.code,
            reason: `it turned the job away (${sent.code})`,
            busy: true,
          };
          pause = Math.min(
            this.#target.maxDelay,
            sent.retryAfterMs ?? this.#backoff(waits),
          );
          continue;
        }
        last = sent;
        if (sent.kind === "refused") {
          // The request's own path opened the breaker.
          break;
        }
        if (sent.state === "unknown" && accepted) {
          throw new RemoteAttemptLostError(
            `The remote executor at ${this.#origin} lost attempt ${record.attemptsMade} of job ${record.id} ("${record.name}"): it had started it, and now has no record of it`,
            {
              endpoint: this.#origin,
              job: record.id,
              attempt: record.attemptsMade,
            },
            { delivery },
          );
        }
        if (sent.state === "running") {
          // Still running there: send it again to join the run. Not a try.
          accepted = true;
          waits += 1;
          pause = this.#backoff(waits);
          continue;
        }
        if (sent.busy === true) {
          waits += 1;
          pause = Math.min(
            this.#target.maxDelay,
            sent.retryAfterMs ?? this.#backoff(waits),
          );
          continue;
        }
        tries += 1;
        if (this.#open !== undefined || tries >= this.#target.attempts) {
          break;
        }
        pause = Math.min(
          this.#target.maxDelay,
          sent.retryAfterMs ?? this.#backoff(tries),
        );
      }

      if (this.#open !== undefined) {
        // The breaker is open: wait in the claim for it to close, then start
        // a fresh round of tries. Nothing burns an attempt meanwhile.
        continue;
      }
      throw new RemoteEndpointError(
        last === undefined
          ? `The remote executor at ${this.#origin} did not answer within ${budget}ms`
          : `The remote executor at ${this.#origin} could not run the attempt: ${last.reason}`,
        last === undefined
          ? { status: null }
          : {
              status: last.status,
              ...(last.problem === undefined ? {} : { problem: last.problem }),
            },
        { endpoint: this.#origin, delivery },
        last?.kind === "retry" && last.cause !== undefined
          ? { cause: last.cause }
          : undefined,
      );
    }
  }

  /**
   * A rejection no wait fixes ends the attempt: a stale fence means a newer
   * claim of the job has reached the executor, and an oversize job is too
   * large on every try. Any other (busy, draining, running elsewhere) is
   * waited on and sent again.
   */
  #refusedJob(record: JobRecord, code: string, handshake: Handshake): void {
    if (code === "TOO_LARGE") {
      throw new RemoteMessageTooLargeError(null, handshake.maxBodyBytes, {
        endpoint: this.#origin,
        job: record.id,
      });
    }
    if (code === "STALE_FENCE") {
      throw new RemoteEndpointError(
        `The remote executor at ${this.#origin} refused attempt ${record.attemptsMade} of job ${record.id} as stale (STALE_FENCE): a newer claim of the job has reached it`,
        { status: 200, problem: code },
        { endpoint: this.#origin },
      );
    }
  }

  /** Whether the executor runs this name, by the target's list or the handshake's. */
  #runs(handshake: Handshake, name: string): boolean {
    const names = this.#target.names ?? handshake.names;
    return names === undefined || names.includes("*") || names.includes(name);
  }

  /**
   * Sends one delivery of the attempt: at once when batches are of one, else
   * into the batch being filled. Resolves with how it went; rejects with the
   * attempt's own abort reason when the attempt ends first.
   */
  #deliver(
    attempt: WorkerTargetAttempt,
    handshake: Handshake,
    delivery: number,
    remaining: number,
    signal: AbortSignal,
  ): Promise<Delivered> {
    if (signal.aborted) {
      return Promise.reject(reasonOf(signal));
    }
    return new Promise<Delivered>((resolve, reject) => {
      // Aborted once the delivery ends, which takes its abort listener off.
      const listening = new AbortController();
      const entry: Delivery = {
        attempt,
        delivery,
        deadline: Date.now() + remaining,
        handshake,
        done: false,
        accepted: false,
        request: undefined,
        finish: (result) => {
          if (entry.done) {
            return;
          }
          entry.done = true;
          listening.abort();
          resolve(entry.accepted ? { ...result, accepted: true } : result);
        },
        fail: (error) => {
          if (entry.done) {
            return;
          }
          entry.done = true;
          listening.abort();
          reject(error as Error);
        },
      };
      signal.addEventListener(
        "abort",
        () => {
          if (entry.done) {
            return;
          }
          entry.done = true;
          const reason = reasonOf(signal);
          const request = entry.request;
          if (request === undefined) {
            // Still waiting for its batch: it was never sent.
            this.#queued = this.#queued.filter((queued) => queued !== entry);
            reject(reason);
            return;
          }
          if (request.deliveries.every((other) => other.done)) {
            request.controller.abort(reason);
          }
          void this.#cancel(attempt, entry.handshake, reason).finally(() => {
            reject(reason);
          });
        },
        { once: true, signal: listening.signal },
      );

      const size = this.#batchSize(handshake);
      if (size <= 1) {
        void this.#post([entry]);
        return;
      }
      this.#queued.push(entry);
      if (this.#queued.length >= size) {
        this.#flush();
      } else {
        this.#flushTimer ??= setTimeout(
          () => this.#flush(),
          this.#target.batchWindow,
        );
      }
    });
  }

  /** Sends every queued delivery, in batches of the size in force. */
  #flush(): void {
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    const queued = this.#queued.filter((entry) => !entry.done);
    this.#queued = [];
    while (queued.length > 0) {
      const size = this.#batchSize(queued[0].handshake);
      void this.#post(queued.splice(0, size));
    }
  }

  /**
   * One signed invoke of the deliveries' jobs, and each delivery ended with
   * its own job's outcome. A batch too large for the executor is split; a
   * single job too large fails at once.
   */
  async #post(deliveries: Delivery[]): Promise<void> {
    const handshake = deliveries[0].handshake;
    const now = Date.now();
    const remaining = Math.min(
      ...deliveries.map((entry) => entry.deadline - now),
    );
    if (remaining <= 0) {
      for (const entry of deliveries) {
        entry.finish({
          kind: "retry",
          status: null,
          reason: "no time was left to send it",
        });
      }
      return;
    }
    const timeouts = deliveries.map((entry) =>
      jobTimeoutOf(entry.attempt.record),
    );
    const longest = timeouts.every((value) => value !== undefined)
      ? Math.max(...(timeouts as number[]))
      : undefined;
    const envelope: InvokeEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "invoke",
      id: requestId("inv"),
      kind: "job",
      now,
      deadlineAt: now + Math.min(remaining, longest ?? remaining),
      namespace: this.#worker.namespace,
      queue: this.#worker.queue,
      worker: { id: this.#worker.workerId, key: this.#worker.workerKey },
      jobs: deliveries.map((entry, index) =>
        this.#jobOf(entry.attempt.record, entry.delivery, timeouts[index]),
      ),
    };
    const body = JSON.stringify(envelope);
    const size = Buffer.byteLength(body);
    if (size > handshake.maxBodyBytes) {
      if (deliveries.length > 1) {
        const half = Math.ceil(deliveries.length / 2);
        await Promise.all([
          this.#post(deliveries.slice(0, half)),
          this.#post(deliveries.slice(half)),
        ]);
        return;
      }
      deliveries[0].fail(
        new RemoteMessageTooLargeError(size, handshake.maxBodyBytes, {
          endpoint: this.#origin,
          job: deliveries[0].attempt.record.id,
        }),
      );
      return;
    }

    const request: InFlight = { controller: new AbortController(), deliveries };
    for (const entry of deliveries) {
      entry.request = request;
    }
    const deadline = AbortSignal.timeout(remaining);
    const fetchSignal = AbortSignal.any([
      request.controller.signal,
      deadline,
      this.#closed.signal,
    ]);
    const streamed = this.#streams(handshake);
    const acceptTimer =
      (handshake.status || streamed) && this.#target.acceptTimeoutMs < remaining
        ? setTimeout(() => {
            void (streamed
              ? this.#streamUnaccepted(request, handshake)
              : this.#checkAccepted(request));
          }, this.#target.acceptTimeoutMs)
        : undefined;

    let response: Response;
    let text: string;
    try {
      response = await this.#transport.exchange("invoke", {
        method: "POST",
        signal: fetchSignal,
        headers: {
          ...this.#target.headers,
          "content-type": "application/json",
          ...(streamed ? { accept: STREAM_ACCEPT } : {}),
          [REMOTE_HEADERS.protocol]: String(handshake.protocol),
          [REMOTE_HEADERS.id]: envelope.id,
          [REMOTE_HEADERS.signature]: await signEnvelopeWith(
            nodeHmacSha256,
            body,
            { direction: "request", secret: this.#target.secret },
          ),
        },
        body,
      });
      const format =
        response.status === 200
          ? streamFormatOf(response.headers.get("content-type"))
          : null;
      if (format !== null) {
        try {
          await this.#readStream(
            response,
            format,
            envelope.id,
            request,
            handshake,
            fetchSignal,
          );
        } finally {
          clearTimeout(acceptTimer);
        }
        return;
      }
      text = await readAnswer(response);
    } catch (error) {
      clearTimeout(acceptTimer);
      if (request.controller.signal.aborted || this.#closed.signal.aborted) {
        // Every delivery has already ended: abandoned by its attempt, or
        // sent again after it went unconfirmed.
        return;
      }
      if (error instanceof TransportFailed && !deadline.aborted) {
        // The provider says how it failed: refused opens the breaker, busy
        // waits uncounted, anything else may have reached the executor.
        const failure = tryFailureOf(error.failure);
        if (failure.kind === "refused") {
          this.#trip(failure.reason, failure.status, failure.problem);
        } else if (failure.kind === "retry" && failure.busy !== true) {
          // Counted, as a 502 is, then asked about before sending again.
          this.#failed(failure.reason, failure.status, failure.problem);
          await this.#lost(deliveries, failure, false);
          return;
        }
        for (const entry of deliveries) {
          entry.finish(failure);
        }
        return;
      }
      await this.#lost(
        deliveries,
        error instanceof RemoteMessageTooLargeError
          ? {
              kind: "retry",
              status: null,
              reason: `its answer is larger than ${MAX_ANSWER_BYTES} bytes`,
              cause: error,
            }
          : {
              kind: "retry",
              status: null,
              reason: deadline.aborted
                ? `no answer within ${remaining}ms`
                : `the request failed: ${messageOf(error)}`,
              cause:
                error instanceof TransportFailed ? error.failure.cause : error,
            },
      );
      return;
    }
    clearTimeout(acceptTimer);

    const { status } = response;
    if (status !== 200) {
      let failure: TryFailure;
      try {
        failure = this.#statusFailure(response, text);
      } catch (error) {
        for (const entry of deliveries) {
          entry.fail(error);
        }
        return;
      }
      if (failure.kind === "refused") {
        this.#trip(failure.reason, failure.status, failure.problem);
      } else if (failure.kind === "retry" && failure.busy !== true) {
        this.#failed(failure.reason, failure.status, failure.problem);
        // A gateway's 502 can follow a run the executor finished: ask before
        // sending it again, as for an answer lost on the way.
        await this.#lost(deliveries, failure, false);
        return;
      }
      for (const entry of deliveries) {
        entry.finish(failure);
      }
      return;
    }

    const verified = await verifyEnvelopeWith(
      nodeHmacSha256,
      text,
      response.headers.get(REMOTE_HEADERS.signature),
      { direction: "response", secret: this.#target.secret },
    );
    if (!verified.ok) {
      const failure: TryFailure = {
        kind: "refused",
        status,
        problem: verified.code,
        reason: `its answer's signature does not verify (${verified.code}): the two sides do not share the key, or something on the way changed the answer`,
      };
      this.#trip(failure.reason, failure.status, failure.problem);
      for (const entry of deliveries) {
        entry.finish(failure);
      }
      return;
    }
    let parsed: ReturnType<typeof parseRemoteResponse>;
    try {
      parsed = parseRemoteResponse(JSON.parse(text));
    } catch {
      parsed = { ok: false, issues: [{ path: "", message: "Not valid JSON" }] };
    }
    if (
      !parsed.ok ||
      parsed.value.op !== "invoke-result" ||
      parsed.value.id !== envelope.id
    ) {
      await this.#lost(deliveries, {
        kind: "retry",
        status,
        reason: !parsed.ok
          ? `its answer is not an invoke result (${parsed.issues.map((issue) => `${issue.path || "body"}: ${issue.message}`).join("; ")})`
          : "its answer belongs to another request",
      });
      return;
    }
    this.#lastSeenAt = Date.now();
    this.#succeeded();
    const outcomes = parsed.value.outcomes;
    const missing: Delivery[] = [];
    for (const entry of deliveries) {
      if (entry.done) {
        continue;
      }
      const { record } = entry.attempt;
      const outcome = outcomes.find(
        (candidate) =>
          candidate.job === record.id &&
          candidate.attempt === record.attemptsMade,
      );
      if (outcome === undefined) {
        missing.push(entry);
      } else if (outcome.op === "rejected") {
        entry.finish({
          kind: "rejected",
          code: outcome.code,
          ...(outcome.retryAfterMs === undefined
            ? {}
            : { retryAfterMs: outcome.retryAfterMs }),
        });
      } else {
        entry.finish({ kind: "outcome", outcome });
      }
    }
    if (missing.length > 0) {
      await this.#lost(
        missing,
        {
          kind: "retry",
          status,
          reason: "its answer has no outcome for the job",
        },
        false,
      );
    }
  }

  /**
   * Deliveries whose answer was lost: an executor that keeps outcomes is
   * asked what became of each attempt before anything is sent again. A
   * finished one settles from its record; the rest end with `failure`,
   * marked with what the executor said. A lost answer counts toward the
   * breaker only when the executor could not be asked either.
   */
  async #lost(
    deliveries: Delivery[],
    failure: Extract<TryFailure, { kind: "retry" }>,
    count = true,
  ): Promise<void> {
    const live = deliveries.filter((entry) => !entry.done);
    if (live.length === 0) {
      return;
    }
    const handshake = live[0].handshake;
    const states = handshake.status
      ? await this.#askStatus(live, handshake)
      : undefined;
    if (count && states === undefined) {
      this.#failed(failure.reason, failure.status, failure.problem);
    }
    for (const entry of live) {
      const known = states?.get(entry.attempt.record.id);
      if (known?.state === "done" && known.outcome !== undefined) {
        entry.finish({
          kind: "outcome",
          outcome: this.#retained(entry, known),
        });
      } else {
        entry.finish(
          known === undefined
            ? failure
            : {
                ...failure,
                state: known.state === "running" ? "running" : "unknown",
              },
        );
      }
    }
  }

  /**
   * The accept check, once `acceptTimeoutMs` has passed with no answer: the
   * executor is asked whether it has started each job. A running one is
   * confirmed and waited for; one it has not started is sent again, and the
   * request abandoned once no delivery waits for it.
   */
  async #checkAccepted(request: InFlight): Promise<void> {
    const pending = request.deliveries.filter(
      (entry) => !entry.done && !entry.accepted,
    );
    if (pending.length === 0) {
      return;
    }
    const states = await this.#askStatus(pending, pending[0].handshake);
    if (states === undefined) {
      // No answer to the question either: keep waiting for the invoke's.
      return;
    }
    const unstarted: Delivery[] = [];
    for (const entry of pending) {
      if (entry.done) {
        continue;
      }
      const known = states.get(entry.attempt.record.id);
      if (known?.state === "running") {
        entry.accepted = true;
      } else if (known?.state === "done" && known.outcome !== undefined) {
        entry.finish({
          kind: "outcome",
          outcome: this.#retained(entry, known),
        });
      } else {
        unstarted.push(entry);
      }
    }
    if (unstarted.length > 0) {
      const reason = `it had not started the job ${this.#target.acceptTimeoutMs}ms after it was sent`;
      this.#failed(reason, null);
      for (const entry of unstarted) {
        entry.finish({ kind: "retry", status: null, reason });
      }
    }
    if (request.deliveries.every((entry) => entry.done)) {
      request.controller.abort(
        new Error("Abandoned: the executor had not started its jobs"),
      );
    }
  }

  /** A retained outcome from `status`, as the delivery's own outcome. */
  #retained(entry: Delivery, known: RemoteAttemptStatus): SettledOutcome {
    return {
      ...known.outcome,
      job: entry.attempt.record.id,
      attempt: entry.attempt.record.attemptsMade,
    } as SettledOutcome;
  }

  /**
   * Asks the executor, signed, what became of the deliveries' attempts. The
   * answer by job id, or `undefined` when no trusted answer arrived.
   */
  async #askStatus(
    deliveries: readonly Delivery[],
    handshake: Handshake,
  ): Promise<Map<string, RemoteAttemptStatus> | undefined> {
    const envelope: StatusEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "status",
      id: requestId("st"),
      jobs: deliveries.map((entry) => ({
        queue: { ns: this.#worker.namespace, queue: this.#worker.queue },
        job: entry.attempt.record.id,
        attempt: entry.attempt.record.attemptsMade,
      })),
    };
    const body = JSON.stringify(envelope);
    try {
      const response = await this.#transport.exchange("status", {
        method: "POST",
        signal: AbortSignal.any([
          this.#closed.signal,
          AbortSignal.timeout(SIDE_TIMEOUT),
        ]),
        headers: {
          ...this.#target.headers,
          "content-type": "application/json",
          [REMOTE_HEADERS.protocol]: String(handshake.protocol),
          [REMOTE_HEADERS.id]: envelope.id,
          [REMOTE_HEADERS.signature]: await signEnvelopeWith(
            nodeHmacSha256,
            body,
            { direction: "request", secret: this.#target.secret },
          ),
        },
        body,
      });
      const text = await readAnswer(response);
      if (response.status !== 200) {
        return undefined;
      }
      const verified = await verifyEnvelopeWith(
        nodeHmacSha256,
        text,
        response.headers.get(REMOTE_HEADERS.signature),
        { direction: "response", secret: this.#target.secret },
      );
      if (!verified.ok) {
        return undefined;
      }
      const parsed = parseRemoteResponse(JSON.parse(text));
      if (
        !parsed.ok ||
        parsed.value.op !== "status-result" ||
        parsed.value.id !== envelope.id
      ) {
        return undefined;
      }
      this.#lastSeenAt = Date.now();
      const states = new Map<string, RemoteAttemptStatus>();
      for (const entry of parsed.value.jobs) {
        const asked = deliveries.find(
          (delivery) =>
            delivery.attempt.record.id === entry.job &&
            delivery.attempt.record.attemptsMade === entry.attempt &&
            entry.queue.ns === this.#worker.namespace &&
            entry.queue.queue === this.#worker.queue,
        );
        if (asked !== undefined) {
          states.set(entry.job, entry);
        }
      }
      return states;
    } catch {
      return undefined;
    }
  }

  /** What a non-200 answer means for the attempt. */
  #statusFailure(response: Response, text: string): TryFailure {
    const { status } = response;
    const problem = problemOf(text);
    const answer = problem === undefined ? `${status}` : `${status} ${problem}`;
    if (status === 401 || status === 403) {
      return {
        kind: "refused",
        status,
        ...(problem === undefined ? {} : { problem }),
        reason: `it refused the worker's signature (${answer}): check that both sides have the same secret and that their clocks agree`,
      };
    }
    if (status === 404 || status === 405 || (status >= 300 && status < 400)) {
      return {
        kind: "refused",
        status,
        ...(problem === undefined ? {} : { problem }),
        reason: `the url does not reach a remote executor (${answer})`,
      };
    }
    if (
      status === 400 &&
      (problem === "UNSUPPORTED_PROTOCOL" || problem === "UNSUPPORTED_OP")
    ) {
      return {
        kind: "refused",
        status,
        problem,
        reason: `it does not speak this worker's protocol (${answer})`,
      };
    }
    if (status === 400 && problem === "VALIDATION") {
      throw new UnrecoverableJobError(
        `The remote executor at ${this.#origin} refused the job's message as malformed: ${text.slice(0, 500)}`,
        { endpoint: this.#origin, status, problem },
      );
    }
    if (status === 413) {
      throw new RemoteMessageTooLargeError(
        null,
        this.#handshake?.maxBodyBytes ?? 1024 * 1024,
        {
          endpoint: this.#origin,
          status,
        },
      );
    }
    const busy =
      status === 429 ||
      (status === 503 && (problem === "BUSY" || problem === "DRAINING"));
    const after = retryAfter(response);
    return {
      kind: "retry",
      status,
      ...(problem === undefined ? {} : { problem }),
      reason: `it answered ${answer}`,
      ...(busy ? { busy: true } : {}),
      ...(after === undefined ? {} : { retryAfterMs: after }),
    };
  }

  /** The job as the invoke carries it. */
  #jobOf(
    record: JobRecord,
    delivery: number,
    timeoutMs: number | undefined,
  ): InvokeEnvelope["jobs"][number] {
    return {
      id: record.id,
      name: record.name,
      data: record.data,
      attempt: record.attemptsMade,
      maxAttempts: record.maxAttempts,
      createdAt: record.createdAt,
      priority: record.priority,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      idempotencyKey: `${this.#worker.namespace}:${this.#worker.queue}:${record.id}:${record.attemptsMade}`,
      fence: fenceOf(record),
      delivery,
      repeatKey: record.repeatKey,
      parent:
        record.flow?.parent === null || record.flow?.parent === undefined
          ? null
          : { queue: record.flow.parent.queue, id: record.flow.parent.id },
    };
  }

  /** Applies a settled outcome through the attempt's own `Job`. */
  async #apply(
    attempt: WorkerTargetAttempt,
    outcome: SettledOutcome,
  ): Promise<unknown> {
    const { job } = attempt;
    for (const entry of outcome.logs ?? []) {
      await job.log(entry.line);
    }
    if (outcome.progress !== undefined && outcome.progress !== null) {
      await job.updateProgress(outcome.progress as RunProgress);
    }
    if (outcome.op === "result") {
      return outcome.result;
    }
    const error = deserializeError(outcome.error as SerializedError);
    if (outcome.status === "handler-not-found") {
      // The executor no longer runs the name: forget the cached list, so the
      // next job of it asks again.
      this.#handshake = undefined;
      throw new HandlerNotFoundError(
        attempt.record.name,
        `The remote executor at ${this.#origin} has no handler for "${attempt.record.name}"`,
        { endpoint: this.#origin },
      );
    }
    if (outcome.status === "failed-fatal") {
      throw new UnrecoverableJobError(
        error.message,
        { endpoint: this.#origin, remoteError: error.name },
        { cause: error },
      );
    }
    throw error;
  }

  /** Whether attempts are sent for a streamed answer under this handshake. */
  #streams(handshake: Handshake): boolean {
    if (
      this.#target.binding === "http" ||
      !handshake.stream ||
      !this.#transport.streams()
    ) {
      return false;
    }
    return this.#target.binding === "http-stream" || this.#buffered !== true;
  }

  /** The record's binding: `"http-stream"` while the `http` facet streams, else the facet's own. */
  #bindingOf(handshake: Handshake): string {
    const binding = this.#transport.binding();
    return binding === "http" && this.#streams(handshake)
      ? "http-stream"
      : binding;
  }

  /**
   * Runs the buffering probe when it is due: once, before the first streamed
   * invoke, and again with each fresh handshake while the path buffers, so a
   * proxy that is fixed is noticed. Only an executor that streams and runs
   * the canary can be probed.
   */
  async #probeIfDue(handshake: Handshake, signal: AbortSignal): Promise<void> {
    if (
      this.#target.binding === "http" ||
      !handshake.stream ||
      !handshake.canary ||
      !this.#transport.streams() ||
      (this.#buffered !== undefined &&
        !(this.#buffered && handshake.at > this.#probedAt))
    ) {
      return;
    }
    try {
      await untilAborted(this.#reprobe(handshake), signal);
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
    }
  }

  /** The buffering probe, shared by everything that asks for it at once. */
  #reprobe(handshake: Handshake): Promise<void> {
    this.#streamProbe ??= this.#probeStream(handshake).finally(() => {
      this.#streamProbe = undefined;
    });
    return this.#streamProbe;
  }

  /**
   * Sends the canary for a streamed answer and records whether its frames
   * arrived as they were sent. A path that held them makes the worker ask
   * for unary answers (unless the target insists on `http-stream`), and says
   * so; one found live again ends that.
   */
  async #probeStream(handshake: Handshake): Promise<void> {
    this.#probedAt = handshake.at;
    const found = handshake.canary
      ? await this.#canary(handshake).catch(() => undefined)
      : undefined;
    const was = this.#buffered;
    if (found === undefined) {
      // No answer to go by: keep streaming; an attempt left unconfirmed
      // asks again.
      this.#buffered ??= false;
      return;
    }
    this.#buffered = found === "held";
    if (this.#buffered && was !== true) {
      this.#worker.logger.warn(
        this.#target.binding === "http-stream"
          ? `Something between this worker and the remote executor at ${this.#origin} holds its streamed answers back: the probe's frames, sent 100ms apart, arrived together. The target's binding is "http-stream", so attempts still stream, but nothing arrives until each ends`
          : `Something between this worker and the remote executor at ${this.#origin} holds its streamed answers back: the probe's frames, sent 100ms apart, arrived together. Attempts are answered once, at their end, until a later probe finds the stream live`,
        { endpoint: this.#origin, binding: "http-stream" },
      );
    } else if (!this.#buffered && was === true) {
      this.#worker.logger.info(
        `The remote executor at ${this.#origin} streams its answers live again: attempts stream`,
        { endpoint: this.#origin, binding: "http-stream" },
      );
    }
  }

  /**
   * One canary, streamed: `"live"` when its progress frames arrived apart,
   * `"held"` when they came together with its result, `undefined` when it
   * did not complete with its nonce.
   */
  async #canary(handshake: Handshake): Promise<"live" | "held" | undefined> {
    const now = Date.now();
    const id = requestId("inv");
    const nonce = crypto.randomUUID();
    const fence = `canary:${now}`;
    const envelope: InvokeEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "invoke",
      id,
      kind: "job",
      now,
      deadlineAt: now + CANARY_TIMEOUT,
      namespace: this.#worker.namespace,
      queue: this.#worker.queue,
      worker: { id: this.#worker.workerId, key: this.#worker.workerKey },
      jobs: [
        {
          id: `canary-${id}`,
          name: REMOTE_CANARY_JOB,
          data: { nonce, steps: 3, stepMs: 100 },
          attempt: 1,
          idempotencyKey: `canary:${id}:1`,
          fence,
          delivery: 1,
        },
      ],
    };
    const body = JSON.stringify(envelope);
    const signal = AbortSignal.any([
      this.#closed.signal,
      AbortSignal.timeout(CANARY_TIMEOUT),
    ]);
    const response = await this.#transport.exchange("invoke", {
      method: "POST",
      signal,
      headers: {
        ...this.#target.headers,
        "content-type": "application/json",
        accept: STREAM_ACCEPT,
        [REMOTE_HEADERS.protocol]: String(handshake.protocol),
        [REMOTE_HEADERS.id]: id,
        [REMOTE_HEADERS.signature]: await signEnvelopeWith(
          nodeHmacSha256,
          body,
          { direction: "request", secret: this.#target.secret },
        ),
      },
      body,
    });
    const format =
      response.status === 200
        ? streamFormatOf(response.headers.get("content-type"))
        : null;
    if (format === null) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    const progress: number[] = [];
    let result: number | undefined;
    let echoed = false;
    const end = await readInvokeStream(response, {
      sid: id,
      keys: this.#keys,
      mac: nodeHmacSha256,
      format,
      window: new TextFrameWindow(),
      jobs: new Map([
        [
          `canary-${id}`,
          {
            fence,
            accepted: () => {},
            progress: async () => {
              progress.push(Date.now());
            },
            log: async () => {},
            outcome: (outcome) => {
              if (outcome.op === "result") {
                result = Date.now();
                echoed =
                  (outcome.result as { nonce?: unknown } | undefined)?.nonce ===
                  nonce;
              }
            },
          } satisfies StreamJob,
        ],
      ]),
    });
    if (end.kind === "refused") {
      this.#trip(end.reason, 200, "SIGNATURE_INVALID");
      return undefined;
    }
    if (result === undefined || !echoed) {
      return undefined;
    }
    return heldTogether(progress, result) ? "held" : "live";
  }

  /**
   * Reads a streamed answer to its end, re-attaching when it is cut and the
   * executor can resume it, and ends each delivery with its job's outcome.
   * A job the stream leaves without one goes the way of a lost answer: the
   * executor is asked about it before anything is sent again.
   */
  async #readStream(
    first: Response,
    firstFormat: StreamFormat,
    sid: string,
    request: InFlight,
    handshake: Handshake,
    signal: AbortSignal,
  ): Promise<void> {
    const { deliveries } = request;
    const jobs = new Map<string, StreamJob>(
      deliveries.map((entry) => [
        entry.attempt.record.id,
        this.#streamJob(entry),
      ]),
    );
    const window = new TextFrameWindow();
    let response = first;
    let format = firstFormat;
    let heard = false;
    for (let rejoins = 0; ;) {
      const end = await readInvokeStream(response, {
        sid,
        keys: this.#keys,
        mac: nodeHmacSha256,
        format,
        jobs,
        window,
        heard: (_op, at) => {
          this.#lastSeenAt = at;
          if (!heard) {
            heard = true;
            this.#succeeded();
          }
        },
      });
      const live = deliveries.filter((entry) => !entry.done);
      if (live.length === 0 || request.controller.signal.aborted) {
        return;
      }
      if (end.kind === "complete") {
        await this.#lost(
          live,
          {
            kind: "retry",
            status: 200,
            reason: "its stream has no outcome for the job",
          },
          false,
        );
        return;
      }
      if (end.kind === "refused") {
        this.#trip(end.reason, 200, "SIGNATURE_INVALID");
        for (const entry of live) {
          entry.finish({
            kind: "refused",
            status: 200,
            problem: "SIGNATURE_INVALID",
            reason: end.reason,
          });
        }
        return;
      }
      if (end.kind === "closed") {
        const busy = end.code === "BUSY" || end.code === "DRAINING";
        const failure: Extract<TryFailure, { kind: "retry" }> = {
          kind: "retry",
          status: 200,
          problem: end.code,
          reason: `it closed the stream early (${end.code})`,
          ...(busy ? { busy: true } : {}),
          ...(end.retryAfterMs === undefined
            ? {}
            : { retryAfterMs: end.retryAfterMs }),
        };
        await this.#lost(live, failure, !busy);
        return;
      }
      if (handshake.resume && rejoins < this.#target.attempts) {
        rejoins += 1;
        const again = await this.#rejoin(
          sid,
          window.delivered,
          handshake,
          signal,
        );
        if (again !== undefined) {
          response = again.response;
          format = again.format;
          continue;
        }
      }
      await this.#lost(live, {
        kind: "retry",
        status: null,
        reason: `its stream was cut: ${end.reason}`,
      });
      return;
    }
  }

  /**
   * Asks for a cut stream again from the frame after `after`, signed over
   * the stream, `Last-Event-ID` and the request's id. The new response when
   * the executor still holds the stream, else `undefined`.
   */
  async #rejoin(
    sid: string,
    after: number,
    handshake: Handshake,
    signal: AbortSignal,
  ): Promise<{ response: Response; format: StreamFormat } | undefined> {
    const id = requestId("ra");
    const last = String(after);
    try {
      const response = await this.#transport.exchange("reattach", {
        method: "GET",
        search: { [REATTACH_QUERY]: sid },
        signal,
        headers: {
          ...this.#target.headers,
          accept: STREAM_ACCEPT,
          "last-event-id": last,
          [REMOTE_HEADERS.protocol]: String(handshake.protocol),
          [REMOTE_HEADERS.id]: id,
          [REMOTE_HEADERS.signature]: await signEnvelopeWith(
            nodeHmacSha256,
            reattachSignedBase(sid, last, id),
            { direction: "request", secret: this.#target.secret },
          ),
        },
      });
      const format =
        response.status === 200
          ? streamFormatOf(response.headers.get("content-type"))
          : null;
      if (format === null) {
        await response.body?.cancel().catch(() => {});
        return undefined;
      }
      return { response, format };
    } catch {
      return undefined;
    }
  }

  /** What one delivery hears from a stream. */
  #streamJob(entry: Delivery): StreamJob {
    const { job, record } = entry.attempt;
    const quietly = async (work: () => Promise<unknown>): Promise<void> => {
      if (entry.done) {
        return;
      }
      try {
        await work();
      } catch (error) {
        // The store missing one progress value or line must not cut the stream.
        this.#worker.logger.debug(
          "A streamed progress value or log line could not be recorded",
          {
            endpoint: this.#origin,
            job: record.id,
            error: messageOf(error),
          },
        );
      }
    };
    return {
      fence: fenceOf(record),
      accepted: () => {
        entry.accepted = true;
      },
      progress: (message) =>
        quietly(() => job.updateProgress(message.progress as RunProgress)),
      log: (message) => quietly(() => job.log(message.message)),
      outcome: (outcome) => {
        if (outcome.op === "rejected") {
          entry.finish({
            kind: "rejected",
            code: outcome.code,
            ...(outcome.retryAfterMs === undefined
              ? {}
              : { retryAfterMs: outcome.retryAfterMs }),
          });
        } else {
          entry.finish({ kind: "outcome", outcome });
        }
      },
    };
  }

  /**
   * The accept check on a stream: no `accepted` within `acceptTimeoutMs`. A
   * path that buffers holds `accepted` too, so the path is probed again
   * first; if it buffers, the answer will come whole at the end, and the
   * request is kept. Otherwise the executor is asked, when it can be, and a
   * job it has not started is sent again.
   */
  async #streamUnaccepted(
    request: InFlight,
    handshake: Handshake,
  ): Promise<void> {
    const pending = request.deliveries.filter(
      (entry) => !entry.done && !entry.accepted,
    );
    if (pending.length === 0) {
      return;
    }
    const [, states] = await Promise.all([
      handshake.canary ? this.#reprobe(handshake) : undefined,
      handshake.status ? this.#askStatus(pending, handshake) : undefined,
    ]);
    const unstarted: Delivery[] = [];
    for (const entry of pending) {
      if (entry.done || entry.accepted) {
        continue;
      }
      const known = states?.get(entry.attempt.record.id);
      if (known?.state === "running") {
        entry.accepted = true;
      } else if (known?.state === "done" && known.outcome !== undefined) {
        entry.finish({
          kind: "outcome",
          outcome: this.#retained(entry, known),
        });
      } else if (this.#buffered !== true) {
        unstarted.push(entry);
      }
    }
    if (unstarted.length > 0) {
      const reason = `it had not confirmed starting the job ${this.#target.acceptTimeoutMs}ms after it was sent`;
      this.#failed(reason, null);
      for (const entry of unstarted) {
        entry.finish({ kind: "retry", status: null, reason });
      }
    }
    if (request.deliveries.every((entry) => entry.done)) {
      request.controller.abort(
        new Error("Abandoned: the executor had not confirmed its jobs"),
      );
    }
  }

  /** A best-effort `cancel` of an aborted attempt, when the executor takes one. */
  async #cancel(
    attempt: WorkerTargetAttempt,
    handshake: Handshake,
    reason: unknown,
  ): Promise<void> {
    if (!handshake.cancel) {
      return;
    }
    const name = reason instanceof Error ? reason.name : "";
    const body = JSON.stringify({
      v: WORKER_PROTOCOL_VERSION,
      op: "cancel",
      id: requestId("can"),
      jobs: [
        {
          queue: { ns: this.#worker.namespace, queue: this.#worker.queue },
          job: attempt.record.id,
          attempt: attempt.record.attemptsMade,
        },
      ],
      reason:
        name === "JobTimeoutError" || name === "TimeoutError"
          ? "timeout"
          : name === "LockLostError"
            ? "lock-lost"
            : name === "WorkerClosedError"
              ? "closing"
              : "cancelled",
    });
    try {
      await this.#transport
        .exchange("cancel", {
          method: "POST",
          signal: AbortSignal.timeout(SIDE_TIMEOUT),
          headers: {
            ...this.#target.headers,
            "content-type": "application/json",
            [REMOTE_HEADERS.protocol]: String(handshake.protocol),
            [REMOTE_HEADERS.signature]: await signEnvelopeWith(
              nodeHmacSha256,
              body,
              { direction: "request", secret: this.#target.secret },
            ),
          },
          body,
        })
        .then((response) => response.body?.cancel());
    } catch {
      // Best effort: the executor's own deadline ends the handler anyway.
    }
  }

  /**
   * The handshake to use, once the breaker lets attempts through: the cached
   * one while it is fresh, else a new one. `fresh` asks again regardless.
   */
  async #ready(signal: AbortSignal, fresh = false): Promise<Handshake> {
    for (;;) {
      if (this.#open !== undefined) {
        await this.#waitForBreaker(signal);
        continue;
      }
      const cached = this.#handshake;
      if (
        !fresh &&
        cached !== undefined &&
        Date.now() - cached.at < this.#target.introspectTtl
      ) {
        return cached;
      }
      this.#handshaking ??= this.#shake().finally(() => {
        this.#handshaking = undefined;
      });
      try {
        return await untilAborted(this.#handshaking, signal);
      } catch (error) {
        if (signal.aborted) {
          throw signal.reason;
        }
        if (
          this.#open === undefined &&
          !(error instanceof TransientHandshake)
        ) {
          throw error;
        }
        if (error instanceof TransientHandshake && this.#open === undefined) {
          // Not yet enough failures to open: back off and ask again.
          await wait(
            Math.min(this.#target.maxDelay, RETRY_BASE * 2 ** this.#failures),
            signal,
          );
        }
        fresh = false;
      }
    }
  }

  /** Waits while the breaker is open, and runs its probe when it is due. */
  async #waitForBreaker(signal: AbortSignal): Promise<void> {
    const open = this.#open;
    if (open === undefined) {
      return;
    }
    const due = open.until - Date.now();
    if (due > 0 && this.#probing === undefined) {
      await wait(due, signal);
    }
    this.#probing ??= this.#probe().finally(() => {
      this.#probing = undefined;
    });
    await untilAborted(this.#probing, signal);
  }

  /** The breaker's half-open probe: a fresh handshake. */
  async #probe(): Promise<void> {
    try {
      const handshake = await this.#shake();
      this.#handshake = handshake;
      this.#open = undefined;
      this.#failures = 0;
      // The outage ends with the next answered invoke, which logs it.
    } catch {
      const open = this.#open;
      if (open !== undefined) {
        const cooldown = Math.min(open.cooldown * 2, BREAKER_MAX_COOLDOWN);
        this.#open = { ...open, until: Date.now() + cooldown, cooldown };
        if (this.#outage !== undefined) {
          this.#outage = { ...this.#outage, cooldown };
        }
      }
    }
  }

  /**
   * Asks the executor for its handshake, signed, and verifies the answer.
   * Opens the breaker on a refusal; counts a transport failure.
   */
  async #shake(): Promise<Handshake> {
    const id = requestId("hs");
    let response: Response;
    let text: string;
    try {
      response = await this.#transport.exchange("handshake", {
        method: "GET",
        signal: AbortSignal.any([
          this.#closed.signal,
          AbortSignal.timeout(this.#timeout() ?? 10_000),
        ]),
        headers: {
          ...this.#target.headers,
          [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
          [REMOTE_HEADERS.id]: id,
          [REMOTE_HEADERS.signature]: await signEnvelopeWith(
            nodeHmacSha256,
            null,
            { direction: "request", secret: this.#target.secret, id },
          ),
        },
      });
      text = await readAnswer(response);
    } catch (error) {
      if (error instanceof TransportFailed) {
        const failure = error.failure;
        if (failure.kind === "refused") {
          this.#trip(failure.reason, failure.status, failure.problem);
        } else if (failure.busy !== true) {
          this.#failed(
            `the handshake failed: ${failure.reason}`,
            failure.status,
            failure.problem,
          );
        }
        throw new TransientHandshake(failure.reason);
      }
      this.#failed(`the handshake failed: ${messageOf(error)}`, null);
      throw new TransientHandshake(messageOf(error));
    }
    if (response.status !== 200) {
      const failure = this.#statusFailure(response, text);
      if (failure.kind === "refused") {
        this.#trip(failure.reason, failure.status, failure.problem);
      } else if (failure.kind === "retry" && failure.busy !== true) {
        this.#failed(failure.reason, failure.status, failure.problem);
      }
      throw new TransientHandshake(failure.reason);
    }

    let document: HandshakeEnvelope | undefined;
    try {
      const parsed = parseRemoteResponse(JSON.parse(text));
      document =
        parsed.ok && parsed.value.op === "handshake" ? parsed.value : undefined;
    } catch {
      document = undefined;
    }
    if (document === undefined) {
      this.#failed("its handshake is not a handshake document", 200);
      throw new TransientHandshake("not a handshake");
    }
    const verified = await verifyEnvelopeWith(
      nodeHmacSha256,
      text,
      response.headers.get(REMOTE_HEADERS.signature),
      { direction: "response", secret: this.#target.secret },
    );
    if (!verified.ok || document.authenticated !== true) {
      const reason =
        document.authenticated === false
          ? "it did not accept the worker's signature on the handshake: the two sides do not share the key, or their clocks disagree"
          : document.authenticated === null ||
              document.authenticated === undefined
            ? "its handshake is unsigned: the worker's signature did not reach it (a proxy dropping the bun-jobs-signature header?)"
            : `its handshake's signature does not verify (${verified.ok ? "" : verified.code})`;
      this.#trip(reason, 200, verified.ok ? undefined : verified.code);
      throw new TransientHandshake(reason);
    }
    const protocol = Math.max(
      ...document.protocols.filter((version) => PROTOCOLS.includes(version)),
    );
    if (!Number.isFinite(protocol)) {
      const reason = `it speaks protocol ${document.protocols.join(", ")}, and this worker speaks ${PROTOCOLS.join(", ")}`;
      this.#trip(reason, 200, "UNSUPPORTED_PROTOCOL");
      throw new TransientHandshake(reason);
    }
    // The smaller of each limit, the executor's and its transport's.
    const limits = this.#transport.reconcile({
      maxDurationMs: document.maxDurationMs,
      maxBodyBytes: document.maxBodyBytes ?? 1024 * 1024,
    });
    const handshake: Handshake = {
      protocol,
      name: document.name,
      runtime: document.runtime,
      names: document.names,
      maxBatch: document.maxBatch,
      maxDurationMs: limits.maxDurationMs,
      maxBodyBytes: limits.maxBodyBytes,
      cancel: document.features?.cancel !== undefined,
      status: document.features?.["attempt-status"] !== undefined,
      stream: document.features?.["progress-stream"] !== undefined,
      resume: document.features?.["stream-resume"] !== undefined,
      canary: document.features?.canary !== undefined,
      at: Date.now(),
    };
    if (this.#target.binding === "http-stream" && !this.#transport.streams()) {
      const reason = `its transport (${this.#transport.binding()}) cannot carry a streamed answer, and the target's binding is "http-stream": set binding "http", or use a provider whose facet streams`;
      this.#trip(reason, null);
      throw new TransientHandshake(reason);
    }
    if (this.#target.binding === "http-stream" && !handshake.stream) {
      const reason =
        'it does not stream its answers (its handshake does not advertise progress-stream), and the target\'s binding is "http-stream": set binding "http", or use an executor that streams';
      this.#trip(reason, 200);
      throw new TransientHandshake(reason);
    }
    this.#handshake = handshake;
    this.#lastSeenAt = handshake.at;
    if (this.#open === undefined) {
      this.#failures = 0;
    }
    return handshake;
  }

  /** A verified answer to an invoke: the breaker's count starts again, and an outage ends. */
  #succeeded(): void {
    this.#failures = 0;
    const outage = this.#outage;
    if (outage !== undefined) {
      this.#outage = undefined;
      this.#worker.logger.info(
        `The remote executor at ${this.#origin} answers again: attempts resume`,
        { endpoint: this.#origin, was: outage.reason },
      );
    }
  }

  /** A transport failure: counted, and the breaker opens at the threshold. */
  #failed(reason: string, status: number | null, problem?: string): void {
    this.#failures += 1;
    if (this.#failures >= BREAKER_THRESHOLD && this.#open === undefined) {
      this.#trip(
        `${this.#failures} transport failures in a row, the last: ${reason}`,
        status,
        problem,
      );
    }
  }

  /**
   * Opens the breaker, and says so once per outage: this is the alert. An
   * outage the probe only seemed to end opens it again for twice as long,
   * without a second alert.
   */
  #trip(reason: string, status: number | null, problem?: string): void {
    if (this.#open !== undefined) {
      return;
    }
    const outage = this.#outage;
    const cooldown =
      outage === undefined
        ? BREAKER_COOLDOWN
        : Math.min(outage.cooldown * 2, BREAKER_MAX_COOLDOWN);
    this.#open = { until: Date.now() + cooldown, cooldown, reason };
    this.#outage = { reason: outage?.reason ?? reason, cooldown };
    if (outage !== undefined) {
      this.#worker.logger.debug(
        `The remote executor at ${this.#origin} still cannot be used: ${reason}. Next try in ${cooldown}ms`,
        {
          endpoint: this.#origin,
          status,
          ...(problem === undefined ? {} : { problem }),
        },
      );
      return;
    }
    this.#worker.logger.error(
      `The remote executor at ${this.#origin} cannot be used: ${reason}. Attempts wait in their claims, and are not failed, until it answers again`,
      {
        endpoint: this.#origin,
        status,
        ...(problem === undefined ? {} : { problem }),
      },
    );
  }

  /** Waits for a slot under `maxInFlight`. */
  async #acquire(signal: AbortSignal): Promise<void> {
    const max = this.#maxInFlight();
    if (max === undefined || this.#inFlight < max) {
      this.#inFlight += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      // Each refers to the other: the grant stops listening, the abort
      // withdraws the grant.
      let grant: () => void = () => {};
      const onAbort = (): void => {
        const index = this.#slots.indexOf(grant);
        if (index !== -1) {
          this.#slots.splice(index, 1);
        }
        reject(reasonOf(signal));
      };
      grant = (): void => {
        signal.removeEventListener("abort", onAbort);
        this.#inFlight += 1;
        resolve();
      };
      if (signal.aborted) {
        reject(reasonOf(signal));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      this.#slots.push(grant);
    });
  }

  /** Frees a slot, and hands what the bound allows to the waiting attempts. */
  #release(): void {
    this.#inFlight -= 1;
    this.#grant();
  }

  /** Hands free slots to waiting attempts, as many as the bound in force allows. */
  #grant(): void {
    for (;;) {
      const max = this.#maxInFlight();
      if (
        this.#slots.length === 0 ||
        (max !== undefined && this.#inFlight >= max)
      ) {
        return;
      }
      this.#slots.shift()?.();
    }
  }
}

/** A provider's delivery failure, as one try's failure. */
function tryFailureOf(failure: TransportFailure): TryFailure {
  return failure.kind === "refused"
    ? {
        kind: "refused",
        status: failure.status,
        problem: failure.problem,
        reason: failure.reason,
      }
    : {
        kind: "retry",
        status: failure.status,
        problem: failure.problem,
        reason: failure.reason,
        cause: failure.cause,
        ...(failure.busy === true ? { busy: true } : {}),
        ...(failure.retryAfterMs === undefined
          ? {}
          : { retryAfterMs: failure.retryAfterMs }),
      };
}

/** A handshake that did not succeed this time; the breaker decides what next. */
class TransientHandshake extends Error {}

/** Resolves with the promise, or rejects with the signal's reason first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(reasonOf(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(reasonOf(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason passes through exactly as it was given
        reject(error);
      },
    );
  });
}
