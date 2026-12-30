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

import type { LogValue } from "@bunnery/common/lib/logging";
import type { JobRecord } from "../../drivers/index";
import type { ConfiguredProvider } from "../../provider/define";
import type { ExecuteFacet } from "../../provider/execute";
import type {
  HandshakeEnvelope,
  HealthEnvelope,
  InvokeEnvelope,
  RemoteAttemptStatus,
  RemoteCapacity,
  RemoteError,
  RemoteHealthCheck,
  RemoteOutcome,
  RemoteRetainedOutcome,
  RemoteRun,
  StatusEnvelope,
} from "../../remote/types";
import type { Logger } from "../../shared/logger";
import type { RunProgress } from "../../shared/progress";
import type { WorkerTargetInfo } from "../../shared/workers";
import type { Job } from "../Job";
import type { WorkerTargetExecutor } from "../workerTarget";
import type { TransportFailure } from "./transport";
import type { StreamFormat } from "../../remote/protocol/http-stream";
import type { StreamEnd, StreamJob } from "./stream";
import type { SerializedError } from "@bunnery/common";
import type { JsonValue } from "@bunnery/common/contract";
import { parseJson, readError } from "@bunnery/common/contract";
import { isJsonObject } from "../../remote/json";
import { Buffer } from "node:buffer";
import { deserializeError } from "@bunnery/common";
import {
  MIN_SECRET_KEY_BYTES,
  REMOTE_HEADERS,
  WORKER_PROTOCOL_VERSION,
} from "../../remote/constants";
import type { RemoteProblemCode } from "../../remote/constants";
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
import { sessionSignedBase } from "../../remote/protocol/sse-session";
import { wssServerNameProblem, wsUrlProblem } from "../../providers/ws/facet";
import { tcpListenUrlProblem } from "../../providers/tcp/listen";
import {
  listenExecutorsOf,
  udpListenUrlProblem,
} from "../../providers/udp/listen";
import { wsListenUrlProblem } from "../../providers/ws/listen";
import { parseRemoteResponse } from "../../remote/schemas";
import {
  keysOf,
  signEnvelopeWith,
  verifyEnvelopeWith,
} from "../../remote/signing";
import {
  ConfigError,
  HandlerNotFoundError,
  readContextValue,
  RemoteAttemptLostError,
  RemoteEndpointError,
  RemoteMessageTooLargeError,
  UnrecoverableJobError,
} from "../../shared/errors";
import { EndpointHealth } from "./health";
import { CLAIM_GATE } from "../claimGate";
import { markRetryable } from "../retryDecided";
import { admissionOf, binaryRefusal, ExecutorListener } from "./listener";
import {
  EndpointSessions,
  NoExecutorConnected,
  SessionRefused,
} from "./sessions";
import {
  endpointOrigin,
  EndpointTransport,
  isTcpUrl,
  TransportFailed,
} from "./transport";
import { parseTcpUrl } from "../../providers/tcp/socket";
import { isUdpUrl, parseUdpUrl } from "../../providers/udp/socket";
import {
  DATAGRAM_KEEPALIVE_MAX_MS,
  resetToken,
} from "../../remote/protocol/datagram";
import { heldTogether, readInvokeStream, TextFrameWindow } from "./stream";
import { isMembers } from "../../shared/members";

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
   * `tcp+tls://host:port`, `tcp://host:port` and `unix:///path` reach an
   * executor served by `serveTcp()`, one long-lived session per connection
   * (the port defaults to 7443). Over `tcp:` to anything but a loopback
   * address every frame after the handshake is sealed with AES-256-GCM.
   * Such a URL takes no `binding` or `headers`, and `tls` only with
   * `tcp+tls:`.
   *
   * Required unless `provider` finds the endpoint itself (its facet has
   * `locate()`), or the worker listens (`listen`); then it must not be given.
   */
  url?: string;
  /**
   * Makes the worker listen for executors that dial in, instead of dialling
   * one: an address (`"wss://0.0.0.0:8443/bun-jobs"`), or the address with
   * its TLS, the executors it accepts, and its own direct address. For
   * executors with no inbound path (behind NAT, ingress off), which dial out
   * to the worker.
   *
   * A worker that listens claims only as many jobs as its connected
   * executors have free, so with none connected it claims nothing. Give
   * `url` or `listen`, not both.
   */
  listen?: string | RemoteListenOptions;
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
   * How the worker checks that the executor works, not only that it
   * answers: the canary (a synthetic job, about 300 ms, run after the first
   * handshake and then every `canaryIntervalMs`), the executor's readiness,
   * and the platform's own probe. What they find is the record's
   * `remote.health`.
   */
  health?: RemoteHealthOptions;
  /**
   * How many sessions to hold open to the executor, for a provider whose
   * facet carries sessions (one long-lived two-way channel carrying many
   * attempts). From `1` to `64`; defaults to `1`. Ignored by the `http` and
   * `http-stream` bindings.
   */
  sessions?: number;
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
   *
   * `"sse"` holds sessions over plain HTTP/1.1 instead: one long-lived event
   * stream per session carries the executor's frames, and the worker's go
   * as signed `POST`s, for a path that strips WebSockets. It needs an
   * `https:` url and one executor instance (or routing that keeps every
   * request of a session on one): a request that reaches another instance
   * is answered `409`, and the worker then gives the binding up for
   * `"http-stream"`. Only ever used when asked for.
   */
  binding?: "http" | "http-stream" | "sse";
  /**
   * The HTTP version of the worker's requests, for the `http` and
   * `http-stream` bindings of a plain `url`. `"2"` and `"3"` are
   * experimental, as Bun marks its HTTP/2 and HTTP/3 clients.
   *
   * - `"1.1"`, the default: `fetch`'s own choice, HTTP/1.1.
   * - `"2"`: every request over HTTP/2, so concurrent invokes share one
   *   connection. Needs an `https:` url, since Bun's `fetch` does not speak
   *   HTTP/2 in clear (h2c), and an executor that serves HTTP/2
   *   (`serveHttp(executor, { http2: true, tls })`): a request to one that
   *   does not fails.
   * - `"3"`: every request over HTTP/3 (QUIC, over UDP). Needs an `https:`
   *   url and an executor that serves HTTP/3
   *   (`serveHttp(executor, { http3: true, tls })`). With `tls`, it also
   *   needs Bun 1.5.0 or later, whose `fetch` takes the target's `tls` over
   *   HTTP/3; without it, the system's trust store, any Bun.
   *
   * Refused with `listen`, `binding: "sse"`, a `provider`, and a `tcp`,
   * `ws` or `wss` url, which do not send HTTP requests of their own.
   */
  httpVersion?: "1.1" | "2" | "3";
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
    /**
     * The longest wait between two tries, in ms, a busy or draining
     * executor's `retry-after` included: a longer one is cut to this.
     * Defaults to `5_000`.
     */
    maxDelay?: number;
  };
}

/** Where and how a remote worker listens for executors that dial in. */
export interface RemoteListenOptions {
  /**
   * The address to listen on; its scheme picks the binding. `wss:` needs
   * `tls`; `ws:` only on a loopback address; `ws+unix:///path` on a Unix
   * socket. A provider whose execute facet listens takes its own schemes.
   */
  url: string;
  /** The listener's certificate, for `wss:`. Read the key from the environment or a secret store; never commit one. */
  tls?: {
    /** PEM certificate chain the executors verify. */
    cert: string;
    /** PEM private key for `cert`. */
    key: string;
    /** PEM certificate(s) client certificates are checked against, for mutual TLS. */
    ca?: string | string[];
    /** Ask each executor for a client certificate, checked against `ca`. Default `false`. */
    requestCert?: boolean;
  };
  /**
   * The executor names accepted, as each executor's `hello` names itself.
   * Any other is refused (`EXECUTOR_UNKNOWN`, WebSocket close 4403). Unset:
   * any executor holding the secret.
   */
  executors?: string[];
  /**
   * This worker's own direct address, sent to each executor as
   * `welcome.resumeAt`. When several workers share one address behind a
   * load balancer, an executor resumes a dropped session by dialling this
   * first, since a resume needs the same worker. Unset: none is sent.
   */
  advertise?: string;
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
  /**
   * How long a session may go quiet in one direction before a `ping` is
   * sent, in ms. Defaults to `10_000`, from `1_000` to `50_000`: under the
   * 30 s idle timeout of common load balancers. The executor's heartbeat
   * interval is at least this.
   */
  keepaliveMs?: number;
  /**
   * How long nothing may arrive from the executor, on a session or a
   * streamed answer, before the channel counts as cut, in ms. Defaults to
   * 2.5 × `keepaliveMs`; at least 2 × `keepaliveMs`. A cut stream is asked
   * for again, and its attempts about with `status`, together, each waiting
   * at most `keepaliveMs`: a confirmed attempt neither answers for is lost.
   * A cut session is resumed when it can be (`resumeWindowMs`); otherwise
   * its attempts are asked about with `status`.
   */
  livenessTimeoutMs?: number;
  /**
   * How long a confirmed attempt may be missing from the executor's
   * heartbeats before it counts as lost, in ms. Defaults to 3 ×
   * `keepaliveMs`; at least 2 × `keepaliveMs`. A lost attempt is asked about
   * with `status` before it is sent again or failed.
   */
  attemptSilenceMs?: number;
  /**
   * How long the worker tries to resume a session whose channel dropped,
   * in ms: it opens a new channel and sends again what the executor has not
   * received, and the executor does the same, so the session's attempts
   * carry on as if nothing happened. Defaults to `30_000`, from `1_000` to
   * `600_000`. Tries back off from 250 ms to 5 s, with jitter. Past it, or
   * when the executor cannot resume the session, the attempts are asked
   * about with `status` on another session. Only for a provider whose
   * channel is resumable, to an executor that advertises `resume`.
   */
  resumeWindowMs?: number;
}

/** How a remote target checks the executor's health. */
export interface RemoteHealthOptions {
  /**
   * Whether to run the canary: a synthetic job (`bun-jobs:canary`) that
   * goes through the executor's whole path, about 300 ms. Defaults to `true`
   * when the executor advertises it. `false` leaves the health at
   * `not-functionally-probed`.
   */
  canary?: boolean;
  /**
   * How often the canary runs once the executor has proved itself, in ms.
   * Defaults to `300_000` (5 minutes): one invocation each time on a
   * platform billed per call. `0` runs it only before work starts: after
   * the first handshake, after one that follows a failure, and as the
   * breaker's probe.
   */
  canaryIntervalMs?: number;
  /** How long one canary may take, in ms. Defaults to `10_000`. One taking more than half of it is `canary-slow`. */
  canaryTimeoutMs?: number;
  /**
   * How often to ask the executor whether it is ready (its `health`
   * operation: the author's checks and its capacity), in ms. Defaults to
   * `60_000`; `0` never asks. An executor that says it is not ready gets no
   * new attempts until it says it is, and that is not counted as a failure.
   */
  readinessIntervalMs?: number;
  /**
   * Whether to ask the platform itself (the provider facet's `probe()`) on
   * the readiness interval, for the Workers page. Defaults to `false`. Its
   * answer is shown, and never decides where work goes.
   */
  probePlatform?: boolean;
}

/** An `"endpoint"` target after validation, with its defaults. Internal. */
export interface ResolvedEndpointTarget {
  /** The executor's URL, parsed, when the target gave one. */
  url: URL | undefined;
  /** Where the worker listens, when the executors dial in. */
  listen: ResolvedListen | undefined;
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
  binding: "http" | "http-stream" | "sse" | undefined;
  /** The HTTP version of the requests; `"1.1"` leaves `fetch` its default. */
  httpVersion: "1.1" | "2" | "3";
  /** What `fetch` is given as `tls`, or `undefined` for its defaults. */
  tls: Readonly<RemoteTlsOptions> | undefined;
  /** How long a session may be quiet before a `ping`, in ms. */
  keepaliveMs: number;
  /** How long nothing may arrive before a channel counts as cut, in ms. */
  livenessTimeoutMs: number;
  /** How long a confirmed attempt may be missing from the heartbeats, in ms. */
  attemptSilenceMs: number;
  /** How long a dropped session is tried for resumption, in ms. */
  resumeWindowMs: number;
  /** The health checks, with their defaults. */
  health: {
    /** Run the canary, when the executor has one. */
    canary: boolean;
    /** The periodic canary's interval, in ms; `0` for none. */
    canaryIntervalMs: number;
    /** One canary's timeout, in ms. */
    canaryTimeoutMs: number;
    /** The readiness question's interval, in ms; `0` for none. */
    readinessIntervalMs: number;
    /** Ask the platform too. */
    probePlatform: boolean;
  };
  /** Sessions to hold, for a session-shaped provider. */
  sessions: number;
}

/** A target's `listen`, checked. */
export interface ResolvedListen {
  /** The address, parsed, without its fragment; `undefined` when the provider names its own (`wsListen`). */
  url: URL | undefined;
  /** What logs and the record name it by: the address without query or credentials; `undefined` with the provider's own. */
  label: string | undefined;
  /** The listener's certificate. */
  tls: Readonly<NonNullable<RemoteListenOptions["tls"]>> | undefined;
  /** The executor names accepted, or `undefined` for any. */
  executors: readonly string[] | undefined;
  /** The worker's own direct address, sent as `welcome.resumeAt`. */
  advertise: string | undefined;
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
  "listen",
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
  "httpVersion",
  "tls",
  "health",
  "sessions",
]);

/** The keys `heartbeat` takes. */
const HEARTBEAT_KEYS: readonly string[] = [
  "acceptTimeoutMs",
  "keepaliveMs",
  "livenessTimeoutMs",
  "attemptSilenceMs",
  "resumeWindowMs",
];

/** The keys `health` takes. */
const HEALTH_KEYS: readonly string[] = [
  "canary",
  "canaryIntervalMs",
  "canaryTimeoutMs",
  "readinessIntervalMs",
  "probePlatform",
];

/** An options object of known keys, or a `ConfigError` naming what is wrong. */
function checkObject<TValue>(
  value: TValue,
  name: string,
  keys: readonly string[],
): void {
  if (value === undefined) {
    return;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(
      `target { kind: "endpoint" } ${name} must be { ${keys.map((key) => `${key}?`).join(", ")} }`,
      { target: "endpoint" },
    );
  }
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined && !keys.includes(key)) {
      throw new ConfigError(
        `target { kind: "endpoint" } ${name} does not take ${key}: it takes ${keys.join(", ")}`,
        { target: "endpoint", key },
      );
    }
  }
}

/** The keys `tls` takes. */
const TLS_KEYS: ReadonlySet<string> = new Set([
  "ca",
  "serverName",
  "cert",
  "key",
]);

/** A copy of a non-empty list of non-empty PEM strings, or `undefined` for anything else. */
function readPemList(value: LogValue): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0) {
      return undefined;
    }
    list.push(item);
  }
  return list;
}

/** Checks a target's `tls`, or a `ConfigError` naming what is wrong. */
function tlsOf<TValue>(value: TValue): RemoteTlsOptions | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isMembers(value)) {
    throw new ConfigError(
      'target { kind: "endpoint" } tls must be { ca?, serverName?, cert?, key? }',
      { target: "endpoint" },
    );
  }
  const out: RemoteTlsOptions = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      continue;
    }
    if (!TLS_KEYS.has(key)) {
      throw new ConfigError(
        `target { kind: "endpoint" } tls does not take ${key}: it takes ${[...TLS_KEYS].join(", ")}`,
        { target: "endpoint", key },
      );
    }
    const text =
      typeof entry === "string" && entry.length > 0 ? entry : undefined;
    const list = key === "ca" ? readPemList(entry) : undefined;
    if (text === undefined && list === undefined) {
      throw new ConfigError(
        `target { kind: "endpoint" } tls.${key} must be ${key === "ca" ? "a PEM string or a list of them" : "a non-empty string"}`,
        { target: "endpoint", key },
      );
    }
    if (key === "ca") {
      out.ca = text ?? list;
    } else if (key === "serverName") {
      out.serverName = text;
    } else if (key === "cert") {
      out.cert = text;
    } else {
      out.key = text;
    }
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
function positive<TValue>(value: TValue, key: string, min = 1): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    throw new ConfigError(
      `target { kind: "endpoint" } ${key} must be a whole number of at least ${min}, not ${String(value)}`,
      { target: "endpoint", [key]: readContextValue(value) },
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

/**
 * A target's `tls`, refused when it sets `serverName` for a `wss:` url on a
 * Bun whose WebSocket client would not check it.
 */
function wssTls(
  url: URL | undefined,
  tls: RemoteTlsOptions | undefined,
): RemoteTlsOptions | undefined {
  if (url?.protocol === "wss:" && tls?.serverName !== undefined) {
    const problem = wssServerNameProblem();
    if (problem !== undefined) {
      throw new ConfigError(`target { kind: "endpoint" } ${problem}`, {
        target: "endpoint",
        key: "tls",
        bun: Bun.version,
      });
    }
  }
  return tls;
}

/** A target's `url`, parsed and checked, without its fragment. */
function endpointUrl<TValue>(value: TValue): URL {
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
  if (isTcpUrl(url)) {
    const parsed = parseTcpUrl(url);
    if (!parsed.ok) {
      throw new ConfigError(
        `target { kind: "endpoint" } url ${parsed.reason}`,
        { target: "endpoint", protocol: url.protocol },
      );
    }
    return url;
  }
  if (isUdpUrl(url)) {
    const parsed = parseUdpUrl(url);
    if (!parsed.ok) {
      throw new ConfigError(
        `target { kind: "endpoint" } url ${parsed.reason}`,
        { target: "endpoint", protocol: url.protocol },
      );
    }
    return url;
  }
  if (url.protocol.startsWith("ws")) {
    const problem = wsUrlProblem(url);
    if (problem !== undefined) {
      throw new ConfigError(`target { kind: "endpoint" } ${problem}`, {
        target: "endpoint",
        protocol: url.protocol,
      });
    }
  } else if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(
      `target { kind: "endpoint" } url must be https:, wss:, tcp+tls: or tcp: (or http: or ws: to a loopback address), or ws+unix: or unix: for a Unix socket, not ${url.protocol}`,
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

/** The keys `listen` takes, as an object. */
const LISTEN_KEYS: readonly string[] = ["url", "tls", "executors", "advertise"];

/** The keys `listen.tls` takes. */
const LISTEN_TLS_KEYS: readonly string[] = ["cert", "key", "ca", "requestCert"];

/** A URL a target names, parsed: a `ConfigError` naming `what` when it is not one, or carries credentials. */
function readUrl(value: unknown, what: string): URL {
  if (typeof value !== "string" || value.length === 0) {
    throw new ConfigError(
      `target { kind: "endpoint" } ${what} must be an address, e.g. "wss://0.0.0.0:8443/bun-jobs"`,
      { target: "endpoint", key: what },
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(
      `target { kind: "endpoint" } ${what} is not a URL: ${JSON.stringify(value)}`,
      { target: "endpoint", key: what },
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError(
      `target { kind: "endpoint" } ${what} must not carry credentials`,
      { target: "endpoint", key: what },
    );
  }
  url.hash = "";
  return url;
}

/** A target's `listen`, checked: a string is the address alone. */
function readListen(value: unknown): ResolvedListen {
  const options = typeof value === "string" ? { url: value } : value;
  if (!isRecord(options) || Array.isArray(options)) {
    throw new ConfigError(
      'target { kind: "endpoint" } listen must be an address or { url, tls?, executors?, advertise? }',
      { target: "endpoint", key: "listen" },
    );
  }
  checkObject(options, "listen", LISTEN_KEYS);
  const url = readUrl("url" in options ? options.url : undefined, "listen.url");
  let tls: ResolvedListen["tls"];
  const given = "tls" in options ? options.tls : undefined;
  if (given !== undefined) {
    checkObject(given, "listen.tls", LISTEN_TLS_KEYS);
    if (!isRecord(given)) {
      throw new ConfigError(
        'target { kind: "endpoint" } listen.tls must be { cert, key, ca?, requestCert? }',
        { target: "endpoint", key: "listen.tls" },
      );
    }
    const cert = readPem("cert" in given ? given.cert : undefined, "cert");
    const key = readPem("key" in given ? given.key : undefined, "key");
    const ca = "ca" in given ? given.ca : undefined;
    if (ca !== undefined && !isPem(ca) && !isPemList(ca)) {
      throw new ConfigError(
        'target { kind: "endpoint" } listen.tls.ca must be PEM text or a list of it',
        { target: "endpoint", key: "listen.tls.ca" },
      );
    }
    const requestCert = "requestCert" in given ? given.requestCert : undefined;
    if (requestCert !== undefined && typeof requestCert !== "boolean") {
      throw new ConfigError(
        'target { kind: "endpoint" } listen.tls.requestCert must be true or false',
        { target: "endpoint", key: "listen.tls.requestCert" },
      );
    }
    tls = Object.freeze({
      cert,
      key,
      ...(ca === undefined
        ? {}
        : { ca: typeof ca === "string" ? ca : [...ca] }),
      ...(requestCert === undefined ? {} : { requestCert }),
    });
  }
  let executors: string[] | undefined;
  const names = "executors" in options ? options.executors : undefined;
  if (names !== undefined) {
    if (!isNameList(names)) {
      throw new ConfigError(
        'target { kind: "endpoint" } listen.executors must be a list of executor names',
        { target: "endpoint", key: "listen.executors" },
      );
    }
    executors = [...names];
  }
  const advertised = "advertise" in options ? options.advertise : undefined;
  const advertise =
    advertised === undefined
      ? undefined
      : readUrl(advertised, "listen.advertise").href;
  // An address with no host (a worker gateway's `gateway:/<path>`) is
  // labelled without the empty authority.
  const label =
    url.host === "" && !url.href.startsWith(`${url.protocol}//`)
      ? `${url.protocol}${url.pathname}`
      : `${url.protocol}//${url.host}${url.pathname}`;
  return { url, label, tls, executors, advertise };
}

/** Whether `value` is an object whose members can be read by name. */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/** Whether `value` is non-empty PEM text. */
function isPem(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Whether `value` is a non-empty list of PEM texts. */
function isPemList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length > 0 && value.every(isPem);
}

/** Whether `value` is a non-empty list of executor names. */
function isNameList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((name) => typeof name === "string" && name.length > 0)
  );
}

/** `listen.tls`'s `cert` or `key`: PEM text, else a `ConfigError` naming it. */
function readPem(value: unknown, key: "cert" | "key"): string {
  if (!isPem(value)) {
    throw new ConfigError(
      `target { kind: "endpoint" } listen.tls needs ${key}, PEM text`,
      { target: "endpoint", key: `listen.tls.${key}` },
    );
  }
  return value;
}

/** The first Bun whose `fetch` takes a target's `tls` (a private CA, a server name) over HTTP/3. */
export const HTTP3_MIN_BUN = "1.5.0";

/**
 * Why this Bun cannot send a target's requests over HTTP/3, or `undefined`
 * when it can. Only a target with `tls` is refused: measured, Bun 1.4.2 to
 * 1.4.5 answer an HTTP/3 request carrying `tls.ca` with `HTTP3Unsupported`,
 * and send one without `tls` (the system's trust store) as 1.5.0 does.
 * Decided by the version, not by a probe: a probe needs a QUIC server with
 * a certificate.
 *
 * @param withTls whether the target sets `tls`.
 */
export function http3Problem(
  withTls: boolean,
  version: string = Bun.version,
): string | undefined {
  if (!withTls) {
    return undefined;
  }
  // The release a build belongs to: a canary's suffix would otherwise sort
  // it before its own release.
  const release = version.split(/[-+]/, 1)[0]!;
  return Bun.semver.order(release, HTTP3_MIN_BUN) >= 0
    ? undefined
    : `httpVersion "3" with tls needs Bun ${HTTP3_MIN_BUN} or later, whose fetch sends HTTP/3 with a target's tls, and this is Bun ${version}`;
}

/** A target's `httpVersion`, checked against the binding it applies to. */
function httpVersionOf(
  target: Partial<RemoteEndpointTarget>,
  url: URL | undefined,
  provider: ResolvedEndpointTarget["provider"],
): "1.1" | "2" | "3" {
  const version = target.httpVersion;
  if (version === undefined) {
    return "1.1";
  }
  if (version !== "1.1" && version !== "2" && version !== "3") {
    throw new ConfigError(
      `target { kind: "endpoint" } httpVersion must be "1.1", "2" or "3", not ${JSON.stringify(version)}`,
      { target: "endpoint", key: "httpVersion" },
    );
  }
  const refuse = (why: string): never => {
    throw new ConfigError(
      `target { kind: "endpoint" } httpVersion applies to the http and http-stream bindings of an https: url, ${why}`,
      { target: "endpoint", key: "httpVersion", httpVersion: version },
    );
  };
  if (target.listen !== undefined) {
    refuse("and this worker listens for executors that dial in");
  }
  if (provider !== undefined) {
    refuse(
      `not to a provider: ${provider.provider.name} brings its own transport`,
    );
  }
  if (target.binding === "sse") {
    refuse('and binding "sse" holds sessions instead');
  }
  if (
    url !== undefined &&
    url.protocol !== "https:" &&
    url.protocol !== "http:"
  ) {
    refuse(`and this one is ${url.protocol}`);
  }
  if (version !== "1.1" && url?.protocol === "http:") {
    throw new ConfigError(
      version === "2"
        ? 'target { kind: "endpoint" } httpVersion "2" needs an https: url: Bun\'s fetch does not speak HTTP/2 in clear (h2c)'
        : 'target { kind: "endpoint" } httpVersion "3" needs an https: url: HTTP/3 is always encrypted',
      { target: "endpoint", key: "httpVersion", httpVersion: version },
    );
  }
  if (version === "3") {
    const problem = http3Problem(target.tls !== undefined);
    if (problem !== undefined) {
      throw new ConfigError(`target { kind: "endpoint" } ${problem}`, {
        target: "endpoint",
        key: "httpVersion",
        httpVersion: version,
        bun: Bun.version,
      });
    }
  }
  return version;
}

/**
 * Validates an `"endpoint"` target and fills its defaults. Throws a
 * `ConfigError` for a bad value, before the worker has any side effects.
 */
export function resolveEndpointTarget(
  target: Partial<RemoteEndpointTarget>,
): ResolvedEndpointTarget {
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
      !(CONFIGURED_PROVIDER in provider) ||
      provider[CONFIGURED_PROVIDER] !== true ||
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
  if (target.listen !== undefined) {
    if (target.url !== undefined) {
      throw new ConfigError(
        'target { kind: "endpoint" } takes a url (the worker dials the executor) or listen (the executors dial the worker), not both',
        { target: "endpoint" },
      );
    }
    if (
      provider !== undefined &&
      settled !== undefined &&
      settled.capabilities.direction !== "reverse"
    ) {
      throw new ConfigError(
        `target { kind: "endpoint" } listen needs a provider whose execute facet listens, and ${provider.provider.name}'s dials (direction "${settled.capabilities.direction}")`,
        { target: "endpoint", provider: provider.provider.name },
      );
    }
    if (locates) {
      throw new ConfigError(
        `target { kind: "endpoint" } takes listen or a provider that names its own address, not both: ${provider!.provider.name} listens at its own; to give executors or advertise, give listen with no provider`,
        { target: "endpoint", provider: provider!.provider.name },
      );
    }
  }
  if (
    target.listen !== undefined ||
    settled?.capabilities.direction === "reverse"
  ) {
    for (const key of ["sessions", "binding"] as const) {
      if (target[key] !== undefined) {
        throw new ConfigError(
          `target { kind: "endpoint" } with listen does not take ${key}: the executors that dial in decide their own sessions`,
          { target: "endpoint", key },
        );
      }
    }
  }
  if (
    target.listen === undefined &&
    settled?.capabilities.direction === "reverse" &&
    !locates
  ) {
    throw new ConfigError(
      `target { kind: "endpoint" } provider ${provider!.provider.name} listens for executors that dial in: give listen, the address to listen on`,
      { target: "endpoint", provider: provider!.provider.name },
    );
  }
  let listen: ResolvedListen | undefined;
  if (target.listen !== undefined) {
    listen = readListen(target.listen);
    if (provider === undefined) {
      // No provider: the built-in WebSocket or TCP listener, for its schemes.
      const scheme = listen.url!.protocol;
      const tcp =
        scheme === "tcp+tls:" || scheme === "tcp:" || scheme === "unix:";
      const udp = scheme === "udp:";
      if (
        !tcp &&
        !udp &&
        scheme !== "wss:" &&
        scheme !== "ws:" &&
        scheme !== "ws+unix:"
      ) {
        throw new ConfigError(
          `target { kind: "endpoint" } listen on ${scheme} needs a provider whose execute facet listens there: with no provider, listen is wss:, ws: on a loopback address, ws+unix:, tcp+tls:, tcp:, unix: or udp:`,
          { target: "endpoint", key: "listen", protocol: scheme },
        );
      }
      const problem = tcp
        ? tcpListenUrlProblem(listen.url!, listen.tls)
        : udp
          ? udpListenUrlProblem(listen.url!, listen.tls)
          : wsListenUrlProblem(listen.url!, listen.tls);
      if (problem !== undefined) {
        throw new ConfigError(`target { kind: "endpoint" } ${problem}`, {
          target: "endpoint",
          key: "listen",
          protocol: scheme,
        });
      }
    }
  } else if (settled?.capabilities.direction === "reverse") {
    // The provider listens at its own address (`wsListen`, `udpListen`),
    // and may name the executors it accepts.
    listen = {
      url: undefined,
      label: undefined,
      tls: undefined,
      executors: listenExecutorsOf(settled),
      advertise: undefined,
    };
  }
  if (provider !== undefined && locates && target.url !== undefined) {
    throw new ConfigError(
      `target { kind: "endpoint" } takes a url or a provider that finds the endpoint itself, not both: ${provider.provider.name} locates it`,
      { target: "endpoint", provider: provider.provider.name },
    );
  }
  if (
    target.url === undefined &&
    listen === undefined &&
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
  if (url !== undefined && isUdpUrl(url) && provider === undefined) {
    // A udp session carries frames, not HTTP requests, and has no TLS.
    if (target.binding !== undefined) {
      throw new ConfigError(
        `target { kind: "endpoint" } binding applies to an https: url, and this one is ${url.protocol} (the udp binding)`,
        { target: "endpoint", binding: target.binding },
      );
    }
    if (
      target.headers !== undefined &&
      Object.keys(target.headers).length > 0
    ) {
      throw new ConfigError(
        `target { kind: "endpoint" } headers apply to an https: url, and this one is ${url.protocol}: a udp session has no headers`,
        { target: "endpoint" },
      );
    }
    if (target.tls !== undefined) {
      throw new ConfigError(
        `target { kind: "endpoint" } tls applies to a tcp+tls: url, and this one is ${url.protocol}: a udp session is sealed with the secret instead`,
        { target: "endpoint" },
      );
    }
  }
  if (url !== undefined && isTcpUrl(url) && provider === undefined) {
    // A tcp session carries frames, not HTTP requests: nothing to stream
    // or not, and no headers to set.
    if (target.binding !== undefined) {
      throw new ConfigError(
        `target { kind: "endpoint" } binding applies to an https: url, and this one is ${url.protocol} (the tcp binding)`,
        { target: "endpoint", binding: target.binding },
      );
    }
    if (
      target.headers !== undefined &&
      Object.keys(target.headers).length > 0
    ) {
      throw new ConfigError(
        `target { kind: "endpoint" } headers apply to an https: url, and this one is ${url.protocol}: a tcp session has no headers`,
        { target: "endpoint" },
      );
    }
    if (target.tls !== undefined && url.protocol !== "tcp+tls:") {
      throw new ConfigError(
        `target { kind: "endpoint" } tls applies to a tcp+tls: url, and this one is ${url.protocol}`,
        { target: "endpoint" },
      );
    }
  }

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
  // the first attempt; then the executor's length, which it refuses below.
  keysOf(secrets).forEach((key, index) => {
    if (key.byteLength < MIN_SECRET_KEY_BYTES) {
      throw new ConfigError(
        `target { kind: "endpoint" }: every key of secret must be at least ${MIN_SECRET_KEY_BYTES} bytes, as the executor requires`,
        { target: "endpoint", index },
      );
    }
  });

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
  checkObject(heartbeat, "heartbeat", HEARTBEAT_KEYS);
  const keepaliveMs =
    heartbeat?.keepaliveMs === undefined
      ? 10_000
      : bounded(
          positive(heartbeat.keepaliveMs, "heartbeat.keepaliveMs", 1_000),
          "heartbeat.keepaliveMs",
          50_000,
        );
  const udp =
    settled?.capabilities.binding === "udp" ||
    settled?.capabilities.binding === "udp-reverse" ||
    (provider === undefined &&
      ((url !== undefined && isUdpUrl(url)) ||
        listen?.url?.protocol === "udp:"));
  if (udp && keepaliveMs > DATAGRAM_KEEPALIVE_MAX_MS) {
    throw new ConfigError(
      `udp needs keepaliveMs ≤ ${DATAGRAM_KEEPALIVE_MAX_MS}: NATs forget a UDP flow after 30 s`,
      { target: "endpoint", key: "heartbeat.keepaliveMs" },
    );
  }
  const livenessTimeoutMs =
    heartbeat?.livenessTimeoutMs === undefined
      ? Math.round(keepaliveMs * 2.5)
      : positive(
          heartbeat.livenessTimeoutMs,
          "heartbeat.livenessTimeoutMs (at least 2 × keepaliveMs)",
          keepaliveMs * 2,
        );
  const attemptSilenceMs =
    heartbeat?.attemptSilenceMs === undefined
      ? keepaliveMs * 3
      : positive(
          heartbeat.attemptSilenceMs,
          "heartbeat.attemptSilenceMs (at least 2 × keepaliveMs)",
          keepaliveMs * 2,
        );
  const resumeWindowMs =
    heartbeat?.resumeWindowMs === undefined
      ? 30_000
      : bounded(
          positive(heartbeat.resumeWindowMs, "heartbeat.resumeWindowMs", 1_000),
          "heartbeat.resumeWindowMs",
          600_000,
        );

  const health = target.health;
  checkObject(health, "health", HEALTH_KEYS);
  for (const flag of ["canary", "probePlatform"] as const) {
    if (health?.[flag] !== undefined && typeof health[flag] !== "boolean") {
      throw new ConfigError(
        `target { kind: "endpoint" } health.${flag} must be true or false`,
        { target: "endpoint", key: flag },
      );
    }
  }
  if (
    health?.probePlatform === true &&
    typeof provider?.execute.probe !== "function"
  ) {
    throw new ConfigError(
      'target { kind: "endpoint" } health.probePlatform needs a provider whose execute facet has probe()',
      { target: "endpoint", key: "probePlatform" },
    );
  }
  const sessions =
    target.sessions === undefined
      ? 1
      : bounded(positive(target.sessions, "sessions"), "sessions", 64);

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
    target.binding !== "http-stream" &&
    target.binding !== "sse"
  ) {
    throw new ConfigError(
      `target { kind: "endpoint" } binding must be "http", "http-stream" or "sse", not ${JSON.stringify(target.binding)}`,
      { target: "endpoint", binding: target.binding },
    );
  }
  if (target.binding === "sse") {
    if (provider !== undefined) {
      throw new ConfigError(
        `target { kind: "endpoint" } binding "sse" takes a url, not a provider: its provider ${provider.provider.name} brings its own transport`,
        { target: "endpoint", binding: "sse" },
      );
    }
    if (
      url !== undefined &&
      url.protocol !== "https:" &&
      url.protocol !== "http:"
    ) {
      throw new ConfigError(
        `target { kind: "endpoint" } binding "sse" takes an https: url, and this one is ${url.protocol}`,
        { target: "endpoint", binding: "sse" },
      );
    }
  }

  const httpVersion = httpVersionOf(target, url, provider);

  return {
    url,
    listen,
    origin: url === undefined ? listen?.label : endpointOrigin(url),
    provider,
    secret: secrets,
    binding: target.binding,
    httpVersion,
    tls: wssTls(url, tlsOf(target.tls)),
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
    keepaliveMs,
    livenessTimeoutMs,
    attemptSilenceMs,
    resumeWindowMs,
    health: {
      canary: health?.canary ?? true,
      canaryIntervalMs:
        health?.canaryIntervalMs === undefined
          ? 300_000
          : positive(health.canaryIntervalMs, "health.canaryIntervalMs", 0),
      canaryTimeoutMs:
        health?.canaryTimeoutMs === undefined
          ? 10_000
          : positive(health.canaryTimeoutMs, "health.canaryTimeoutMs"),
      readinessIntervalMs:
        health?.readinessIntervalMs === undefined
          ? 60_000
          : positive(
              health.readinessIntervalMs,
              "health.readinessIntervalMs",
              0,
            ),
      probePlatform: health?.probePlatform ?? false,
    },
    sessions,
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
/** While the executor says it is not ready, how often to ask again, at most, in ms. */
const NOT_READY_RECHECK_MS = 5_000;

/** How one canary went. */
interface CanaryOutcome {
  /** Whether it passed: its nonce echoed, every author check passing. */
  ok: boolean;
  /** How long it took, in ms. */
  latencyMs: number;
  /** Why it failed, secret-free. */
  detail?: string;
  /** It ran out of `canaryTimeoutMs`. */
  timedOut?: boolean;
  /** The executor turned it away (busy, draining): no evidence either way. */
  skipped?: boolean;
  /** Its frames or answer did not verify: the breaker is already open. */
  refused?: boolean;
  /** Streamed, and its progress frames arrived together: the path buffers. */
  held?: boolean;
}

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
  /** The runner ids whose runs it runs, or `undefined` when it does not advertise `run`. */
  runners: readonly string[] | undefined;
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
  /** Whether it advertised `health`: it answers the readiness question. */
  health: boolean;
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
      /** The transport error, read as an `Error`, if one was thrown. */
      cause?: Error;
      /**
       * What the executor said of the attempt when asked after a lost
       * answer: `running` (send again, to join it) or `unknown`; `silent`
       * when it was asked after a cut stream and did not answer in time.
       * Absent when it could not be asked.
       */
      state?: "running" | "unknown" | "silent";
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
  readonly attempt: EndpointAttempt;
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
  fail: (error: Error) => void;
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
function messageOf<TError>(error: TError): string {
  return readError(error).message;
}

/** An id for one request: unique per request, transport retries included. */
function requestId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
}

/**
 * An aborted signal's reason, unchanged when it is an `Error` (any other
 * reason is wrapped in one). The worker's signals abort with an error (a
 * timeout, a lost lock, a closing worker), which an attempt rethrows as it
 * was given, so the worker can tell them apart.
 */
function reasonOf(signal: AbortSignal): Error {
  return readError(signal.reason);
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
    const read = await reader.read();
    // A body's chunks are bytes; anything else ends the read.
    if (read.done || !(read.value instanceof Uint8Array)) {
      break;
    }
    const value = read.value;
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
/** The problem codes of an executor refusing a request's signature, always with a 401. */
const SIGNATURE_PROBLEMS: ReadonlySet<string> = new Set([
  "SIGNATURE_MISSING",
  "SIGNATURE_INVALID",
  "SIGNATURE_TIMESTAMP",
  "REPLAYED",
] satisfies RemoteProblemCode[]);

function problemOf(text: string): string | undefined {
  try {
    const value = parseJson(text);
    return isJsonObject(value) && typeof value.code === "string"
      ? value.code
      : undefined;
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

/**
 * One attempt as the target is handed it: a worker's (`WorkerTargetAttempt`
 * is one), or a remote runner's run, which has no `Job` and writes its
 * progress and log lines through the run instead. Internal.
 */
export interface EndpointAttempt {
  /** Where its progress and log lines go: the worker's `Job`, or the run's own. */
  job: Pick<Job, "log" | "updateProgress">;
  /** The claimed record, or the record a run is sent as. */
  record: JobRecord;
  /** The attempt's context: its signal. */
  context: {
    /** Aborted when the attempt is abandoned. */
    signal: AbortSignal;
  };
  /** A run's own part of the invoke: present exactly for a run. */
  run?: RemoteRun;
  /** A run's messages over a session; absent for a job. */
  messages?: EndpointRunMessages;
}

/** How a run's messages meet the session carrying it. Internal. */
export interface EndpointRunMessages {
  /**
   * The run's invoke went out on a session: `post` sends a message on it,
   * `true` once handed over and `false` once that session or the run there
   * has ended. Called again when a later delivery goes out on another.
   */
  opened: (post: <TMessage>(data: TMessage) => boolean) => void;
  /** The executor's run sent a message, as the JSON it arrived as. */
  received: (data: JsonValue) => void;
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
  /**
   * What it sends: a worker's jobs (the default), or a remote runner's runs.
   * A run waits for nothing an executor could clear on its own: a breaker
   * that is open, an executor that is not ready and a canary that fails
   * each fail it at once with `RemoteEndpointError`.
   */
  unit?: "job" | "run";
  /** Told when the endpoint's health changes. */
  onHealth?: (health: {
    /** The new state. */
    state: string;
    /** Why, when not healthy. */
    reason?: string;
  }) => void;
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
  /**
   * Aborted when the worker begins to close ({@link RemoteTarget.beginClose}):
   * an attempt still waiting for the executor to become usable gives up with
   * {@link UnsentOnClose}, since nothing of it has reached the executor.
   */
  readonly #parked = new AbortController();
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
  /** The endpoint's health: canaries, readiness, the platform's probe. */
  readonly #health: EndpointHealth;
  /** The session pool, once the facet turns out to carry sessions. */
  #sessions: EndpointSessions | undefined;
  /**
   * Whether the executor has passed a canary since the worker started or
   * last stopped trusting it; `true` at once when no canary runs. A
   * handshake while it is `false` runs one before any attempt is sent.
   */
  #proven = false;
  /** The periodic canary's timer. */
  #canaryTimer: ReturnType<typeof setInterval> | undefined;
  /** The next readiness question's timer. */
  #readinessTimer: ReturnType<typeof setTimeout> | undefined;
  /** Attempts waiting for the executor to say it is ready again. */
  #readyWaiters: (() => void)[] = [];
  /** A canary in progress, shared. */
  #canaryRun: Promise<CanaryOutcome> | undefined;
  /** The health last announced. */
  #announced: { state: string; reason?: string } = { state: "unknown" };
  /** What has been warned about and not yet recovered from. */
  readonly #warned = new Set<"canary" | "readiness">();
  /** Whether this target sends runs rather than jobs. */
  readonly #runs: boolean;
  /** Attempts `stop()` asked about, by record id, until their `run()` ends: none is sent after. */
  readonly #stopped = new Set<string>();
  /** Attempts in `run()` now, sent or not: what the claim gate takes off the executors' free capacity. */
  #running = 0;
  /** The registry of executors that dial in, when the target listens; started by the claim gate's first watch. */
  #listener: ExecutorListener | undefined;
  /** The claim loops the claim gate wakes when the executors' capacity rises. */
  readonly #gateWatchers = new Set<() => void>();

  constructor(
    /** The validated target. */
    target: ResolvedEndpointTarget,
    /** The worker it serves. */
    worker: EndpointWorker,
  ) {
    this.#target = target;
    this.#worker = worker;
    this.#runs = worker.unit === "run";
    this.#keys = keysOf(target.secret);
    this.#health = new EndpointHealth(target.health.canaryTimeoutMs);
    this.#transport = new EndpointTransport(
      target.url ?? target.listen?.url,
      target.provider,
      worker.logger,
      target.tls ?? target.listen?.tls,
      // A session's opening request (a WebSocket upgrade) is signed as the
      // handshake's GET is, fresh for each open.
      async () => {
        const id = requestId("op");
        return {
          ...target.headers,
          [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
          [REMOTE_HEADERS.id]: id,
          [REMOTE_HEADERS.signature]: await signEnvelopeWith(
            nodeHmacSha256,
            null,
            { direction: "request", secret: target.secret, id },
          ),
        };
      },
      target.listen?.label,
      target.listen !== undefined,
      target.binding === "sse"
        ? {
            // The open is signed over its hello, as any POST over its body;
            // a session POST over its session's id and its frames.
            sign: async (body, sid) => {
              const id = requestId("ss");
              return {
                ...target.headers,
                [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
                [REMOTE_HEADERS.id]: id,
                [REMOTE_HEADERS.signature]: await signEnvelopeWith(
                  nodeHmacSha256,
                  sid === undefined ? body : sessionSignedBase(sid, body),
                  { direction: "request", secret: target.secret },
                ),
              };
            },
            verify: async (body, header) =>
              (
                await verifyEnvelopeWith(nodeHmacSha256, body, header, {
                  direction: "response",
                  secret: target.secret,
                })
              ).ok,
          }
        : undefined,
      target.httpVersion,
    );
    // The sse binding given up: what the sessions carried is settled over
    // plain HTTP, and the next attempt asks for the HTTP handshake (the
    // session's is kept, out of date, for the record until then).
    this.#transport.onFallBack(() => {
      const pool = this.#sessions;
      this.#sessions = undefined;
      if (this.#handshake !== undefined) {
        this.#handshake = { ...this.#handshake, at: 0 };
      }
      void pool?.close();
    });
    if (target.listen !== undefined) {
      // A listening datagram facet's welcome and stateless reset carry the
      // reset token of each connection id, with the key that signs.
      const signing = this.#keys[0]!;
      this.#transport.resetTokens((connId) =>
        resetToken(nodeHmacSha256, signing, connId),
      );
    }
    if (target.listen !== undefined) {
      // The executors dial in: the worker claims only what they have free.
      // Not a declared member, so no public type names it.
      Object.defineProperty(this, CLAIM_GATE, {
        value: Object.freeze({
          capacity: () =>
            Math.max(
              0,
              this.#pool().free() - (this.#running - this.#pool().placed()),
            ),
          watch: (wake: () => void) => {
            this.#gateWatchers.add(wake);
            this.#startListening();
            return () => {
              this.#gateWatchers.delete(wake);
            };
          },
        }),
      });
    }
  }

  /** Starts the executor registry, once, when the target listens. */
  #startListening(): void {
    const listen = this.#target.listen;
    if (listen === undefined || this.#listener !== undefined) {
      return;
    }
    if (this.#closed.signal.aborted) {
      return;
    }
    const admit = admissionOf(this.#target.provider?.execute);
    const refuseBinary = binaryRefusal(
      this.#keys,
      () => this.#transport.capabilities()?.maxFrameBytes,
    );
    this.#listener = new ExecutorListener({
      listen: (signal) => this.#transport.listen(signal),
      keys: this.#keys,
      pool: this.#pool(),
      ...(admit === undefined ? {} : { admit }),
      ...(listen.executors === undefined
        ? {}
        : { executors: listen.executors }),
      ...(listen.advertise === undefined
        ? {}
        : { advertise: listen.advertise }),
      // Read per connection: the facet is known once it begins to listen.
      capabilities: () => this.#transport.capabilities(),
      // A binary binding's refusal is a signed frame first, since a stream
      // carries no close reason; a text one closes with the code.
      refuse: async (duplex, code, detail, verified) => {
        if (this.#transport.capabilities()?.encoding === "binary") {
          await refuseBinary(duplex, code, detail, verified);
          return;
        }
        await duplex.close({ code, reason: code });
      },
      label: listen.label ?? this.#transport.name(),
      logger: this.#worker.logger,
    });
    this.#listener.start();
  }

  /** Wakes the claim loops waiting for capacity. */
  #capacityRose(): void {
    for (const wake of this.#gateWatchers) {
      wake();
    }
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
    const names = this.#runs
      ? handshake.runners
      : (this.#target.names ?? handshake.names);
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
      health: this.#health.info(this.#healthInputs(handshake)),
      ...(this.#sessions === undefined
        ? {}
        : { sessions: this.#sessions.counts() }),
    };
  }

  /** What the health state is computed from, besides its own evidence. */
  #healthInputs(handshake: Handshake | undefined) {
    return {
      breakerOpen: this.#open !== undefined,
      handshaken: handshake !== undefined,
      canary: handshake !== undefined && this.#canaries(handshake),
      buffered: this.#buffered === true,
      reports: handshake !== undefined && this.#streams(handshake),
    };
  }

  /** Whether the canary runs against this executor. */
  #canaries(handshake: Handshake): boolean {
    return this.#target.health.canary && handshake.canary;
  }

  /** Announces a change of health, once per change. */
  #healthChanged(): void {
    const { state, reason } = this.#health.state(
      this.#healthInputs(this.#handshake),
    );
    if (state === this.#announced.state && reason === this.#announced.reason) {
      return;
    }
    this.#announced = { state, ...(reason === undefined ? {} : { reason }) };
    try {
      this.#worker.onHealth?.(this.#announced);
    } catch {
      // A listener's failure is not the endpoint's.
    }
  }

  /** A warned condition is over; when none is left, says so once. */
  #recovered(what: "canary" | "readiness"): void {
    if (!this.#warned.delete(what) || this.#warned.size > 0) {
      return;
    }
    this.#worker.logger.info(
      `The remote executor at ${this.#origin} is healthy again`,
      { endpoint: this.#origin },
    );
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
  async run(attempt: EndpointAttempt): Promise<JsonValue | undefined> {
    const signal = AbortSignal.any([
      attempt.context.signal,
      this.#closed.signal,
    ]);
    this.#running += 1;
    try {
      await this.#acquire(signal);
      try {
        return await this.#attempt(attempt, signal);
      } finally {
        this.#release();
      }
    } finally {
      this.#running -= 1;
      this.#stopped.delete(attempt.record.id);
    }
  }

  /**
   * Asks the executor to stop an attempt still running, without abandoning
   * it here: its outcome, which the executor answers as it aborts the
   * handler, still arrives through `run()`. A courtesy, as every cancel is.
   */
  async stop(record: JobRecord, why: "timeout" | "cancelled"): Promise<void> {
    // Not sent yet: it never will be.
    this.#stopped.add(record.id);
    const handshake = this.#handshake;
    if (handshake === undefined) {
      return;
    }
    const reason = new Error(why);
    reason.name = why === "timeout" ? "TimeoutError" : "AbortError";
    await this.#cancel(record, handshake, reason);
  }

  /**
   * Whether the executor is reached over sessions, the one binding that
   * carries a run's messages: `undefined` until the transport is known.
   */
  carriesSessions(): boolean | undefined {
    if (this.#target.binding === "sse") {
      // Until the binding is given up for http-stream.
      return this.#transport.sessions();
    }
    // A plain `url`'s facet is known at once: `ws:` and `wss:` carry
    // sessions, `http:` and `https:` do not.
    const capabilities = this.#transport.capabilities();
    return capabilities === undefined
      ? undefined
      : capabilities.shape === "session";
  }

  /**
   * Called when the worker begins to close, gracefully or not: the attempts
   * parked behind an open breaker, which the executor has never seen, end at
   * once with {@link UnsentOnClose} rather than holding the close for its
   * whole drain. Attempts already sent are left to finish.
   */
  beginClose(): void {
    this.#parked.abort(
      new UnsentOnClose(
        `The worker closed while the remote executor at ${this.#origin} could not be used; the job was never sent`,
      ),
    );
  }

  /** Stops every wait; in-flight requests are aborted by their attempts. */
  close(): void {
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    clearInterval(this.#canaryTimer);
    this.#canaryTimer = undefined;
    clearTimeout(this.#readinessTimer);
    this.#readinessTimer = undefined;
    for (const waiter of this.#readyWaiters.splice(0)) {
      waiter();
    }
    void this.#listener?.stop();
    void this.#sessions?.close();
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
    if (this.#runs) {
      // A run's invoke carries exactly one run.
      return 1;
    }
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
    attempt: EndpointAttempt,
    signal: AbortSignal,
  ): Promise<JsonValue | undefined> {
    const { record } = attempt;
    let handshake = await this.#ready(signal);

    if (
      !this.#serves(handshake, record.name) &&
      this.#target.names === undefined
    ) {
      // The cache may predate a deploy that added the name: ask once more.
      handshake = await this.#ready(signal, true);
    }
    if (!this.#serves(handshake, record.name)) {
      throw new HandlerNotFoundError(
        record.name,
        this.#runs
          ? handshake.runners === undefined
            ? `The remote executor at ${this.#origin} runs no runner's runs: it does not advertise "run"`
            : `The remote executor at ${this.#origin} has no run handler for runner "${record.name}"`
          : `The remote executor at ${this.#origin} has no handler for "${record.name}"`,
        { endpoint: this.#origin },
      );
    }
    if (this.#runs && handshake.health) {
      // A run has no claim to wait in: whether the executor is ready is
      // asked before each one, not on a timer.
      await this.#readiness();
    }
    const jobTimeout = record.opts.timeout;
    if (
      typeof jobTimeout === "number" &&
      jobTimeout > 0 &&
      jobTimeout > handshake.maxDurationMs
    ) {
      throw new UnrecoverableJobError(
        this.#runs
          ? `Run ${record.id} of runner "${record.name}" has a ${jobTimeout}ms timeout, longer than the ${handshake.maxDurationMs}ms the remote executor at ${this.#origin} lets one invoke run`
          : `Job ${record.id} ("${record.name}") has a ${jobTimeout}ms timeout, longer than the ${handshake.maxDurationMs}ms the remote executor at ${this.#origin} lets one invoke run`,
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
      if (this.#stopped.has(record.id)) {
        const stopped = new Error(
          `${this.#runs ? "The run" : "The attempt"} was stopped before it was sent`,
        );
        stopped.name = "AbortError";
        throw stopped;
      }
      if (this.#health.notReady !== undefined) {
        if (this.#runs) {
          throw new RemoteEndpointError(
            `The remote executor at ${this.#origin} is not ready (${this.#health.notReady}), so the run was not sent`,
            { status: null },
            { endpoint: this.#origin, reason: this.#health.notReady },
          );
        }
        // The executor said it is not ready: no new attempt until it is.
        await this.#whenReady(signal);
        continue;
      }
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
        if (sent.state === "silent" && accepted) {
          throw new RemoteAttemptLostError(
            `The remote executor at ${this.#origin} lost attempt ${record.attemptsMade} of job ${record.id} ("${record.name}"): it had started it, then ${sent.reason}, and it did not answer what became of the attempt within ${this.#target.keepaliveMs}ms`,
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

      if (this.#open !== undefined && !this.#runs) {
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

  /**
   * Whether the executor runs this name, by the target's list or the
   * handshake's: a job's name, or for a run its runner id, which only an
   * executor advertising `run` serves.
   */
  #serves(handshake: Handshake, name: string): boolean {
    if (this.#runs) {
      const runners = handshake.runners;
      return (
        runners !== undefined &&
        (runners.includes("*") || runners.includes(name))
      );
    }
    const names = this.#target.names ?? handshake.names;
    return names === undefined || names.includes("*") || names.includes(name);
  }

  /**
   * Sends one delivery of the attempt: at once when batches are of one, else
   * into the batch being filled. Resolves with how it went; rejects with the
   * attempt's own abort reason when the attempt ends first.
   */
  #deliver(
    attempt: EndpointAttempt,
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
          reject(error);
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
          void this.#cancel(attempt.record, entry.handshake, reason).finally(
            () => {
              reject(reason);
            },
          );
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
      ? Math.max(...timeouts)
      : undefined;
    const run = deliveries[0].attempt.run;
    const envelope: InvokeEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "invoke",
      id: requestId("inv"),
      kind: run === undefined ? "job" : "run",
      now,
      deadlineAt: now + Math.min(remaining, longest ?? remaining),
      namespace: this.#worker.namespace,
      queue: this.#worker.queue,
      worker: { id: this.#worker.workerId, key: this.#worker.workerKey },
      jobs: deliveries.map((entry, index) =>
        this.#jobOf(entry.attempt.record, entry.delivery, timeouts[index]),
      ),
      ...(run === undefined ? {} : { run }),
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
    if (this.#transport.sessions()) {
      await this.#postSession(envelope, request, fetchSignal);
      return;
    }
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
                error instanceof TransportFailed
                  ? error.failure.cause
                  : readError(error),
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
          entry.fail(readError(error));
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
      parsed = parseRemoteResponse(parseJson(text));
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
  /**
   * One invoke over a session: its jobs' frames routed as a stream's are,
   * and the invoke ended the way a stream ends.
   */
  async #postSession(
    envelope: InvokeEnvelope,
    request: InFlight,
    signal: AbortSignal,
  ): Promise<void> {
    const { deliveries } = request;
    const jobs = new Map<string, StreamJob>(
      deliveries.map((entry) => [
        entry.attempt.record.id,
        this.#streamJob(entry),
      ]),
    );
    const now = Date.now();
    const remaining = Math.min(
      ...deliveries.map((entry) => entry.deadline - now),
    );
    const acceptTimer =
      this.#target.acceptTimeoutMs < remaining
        ? setTimeout(() => {
            void this.#checkAccepted(request);
          }, this.#target.acceptTimeoutMs)
        : undefined;
    let end: StreamEnd;
    try {
      end = await this.#pool().invoke(envelope, jobs, signal);
    } catch (error) {
      if (request.controller.signal.aborted || this.#closed.signal.aborted) {
        return;
      }
      if (error instanceof TransportFailed) {
        const failure = tryFailureOf(error.failure);
        if (failure.kind === "refused") {
          this.#trip(failure.reason, failure.status, failure.problem);
        }
        for (const entry of deliveries) {
          entry.finish(failure);
        }
        return;
      }
      const reason = messageOf(error);
      if (error instanceof NoExecutorConnected) {
        // Nothing is wrong with an address no executor has dialled yet.
        throw new TransientHandshake(reason);
      }
      if (error instanceof SessionRefused && error.refused) {
        this.#trip(reason, null, "SIGNATURE_INVALID");
        for (const entry of deliveries) {
          entry.finish({
            kind: "refused",
            status: null,
            problem: "SIGNATURE_INVALID",
            reason,
          });
        }
        return;
      }
      await this.#lost([...deliveries], {
        kind: "retry",
        status: null,
        reason: `no session could carry it: ${reason}`,
      });
      return;
    } finally {
      clearTimeout(acceptTimer);
    }
    this.#lastSeenAt = Date.now();
    const live = deliveries.filter((entry) => !entry.done);
    if (end.kind === "complete") {
      this.#succeeded();
    }
    if (live.length === 0 || request.controller.signal.aborted) {
      return;
    }
    switch (end.kind) {
      case "refused": {
        this.#trip(end.reason, null, "SIGNATURE_INVALID");
        for (const entry of live) {
          entry.finish({
            kind: "refused",
            status: null,
            problem: "SIGNATURE_INVALID",
            reason: end.reason,
          });
        }
        return;
      }
      case "closed": {
        const busy = end.code === "BUSY" || end.code === "DRAINING";
        await this.#lost(
          live,
          {
            kind: "retry",
            status: null,
            problem: end.code,
            reason: `it closed the session early (${end.code})`,
            ...(busy ? { busy: true } : {}),
            ...(end.retryAfterMs === undefined
              ? {}
              : { retryAfterMs: end.retryAfterMs }),
          },
          !busy,
        );
        return;
      }
      case "cut": {
        await this.#lost(live, {
          kind: "retry",
          status: null,
          reason: `its session was cut: ${end.reason}`,
        });
        return;
      }
      default: {
        await this.#lost(
          live,
          {
            kind: "retry",
            status: null,
            reason: "its session has no outcome for the job",
          },
          false,
        );
      }
    }
  }

  /**
   * Ends deliveries whose answer was lost, after asking the executor what
   * became of them when it can say. `asked` is a question already sent (a
   * cut stream's, sent beside the re-attach); with it, no answer in time is
   * itself the answer, and an attempt the executor had confirmed is lost.
   */
  async #lost(
    deliveries: Delivery[],
    failure: Extract<TryFailure, { kind: "retry" }>,
    count = true,
    asked?: Promise<Map<string, RemoteAttemptStatus> | undefined>,
  ): Promise<void> {
    const live = deliveries.filter((entry) => !entry.done);
    if (live.length === 0) {
      return;
    }
    const handshake = live[0].handshake;
    const states = !handshake.status
      ? undefined
      : asked === undefined
        ? await this.#askStatus(live, handshake)
        : await asked;
    if (count && states === undefined) {
      this.#failed(failure.reason, failure.status, failure.problem);
    }
    // After a cut, the executor's silence is an answer: one that cannot say
    // within its interval what became of the attempt has lost it, rather
    // than being sent the job again while it answers nothing.
    const silent =
      handshake.status && asked !== undefined && states === undefined;
    for (const entry of live) {
      const known = states?.get(entry.attempt.record.id);
      if (known?.state === "done" && known.outcome !== undefined) {
        entry.finish({
          kind: "outcome",
          outcome: this.#retained(entry, known.outcome),
        });
      } else {
        entry.finish(
          known === undefined
            ? silent
              ? { ...failure, state: "silent" }
              : failure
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
          outcome: this.#retained(entry, known.outcome),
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
  #retained(entry: Delivery, known: RemoteRetainedOutcome): SettledOutcome {
    return {
      ...known,
      job: entry.attempt.record.id,
      attempt: entry.attempt.record.attemptsMade,
    };
  }

  /**
   * Asks the executor, signed, what became of the deliveries' attempts. The
   * answer by job id, or `undefined` when no trusted answer arrived.
   */
  async #askStatus(
    deliveries: readonly Delivery[],
    handshake: Handshake,
    timeoutMs = SIDE_TIMEOUT,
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
    if (this.#transport.sessions()) {
      const answered = await this.#sessions?.status(
        envelope.jobs,
        AbortSignal.any([this.#closed.signal, AbortSignal.timeout(timeoutMs)]),
      );
      if (answered === undefined) {
        return undefined;
      }
      this.#lastSeenAt = Date.now();
      return this.#statesOf(deliveries, answered);
    }
    const body = JSON.stringify(envelope);
    try {
      const response = await this.#transport.exchange("status", {
        method: "POST",
        signal: AbortSignal.any([
          this.#closed.signal,
          AbortSignal.timeout(timeoutMs),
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
      const parsed = parseRemoteResponse(parseJson(text));
      if (
        !parsed.ok ||
        parsed.value.op !== "status-result" ||
        parsed.value.id !== envelope.id
      ) {
        return undefined;
      }
      this.#lastSeenAt = Date.now();
      return this.#statesOf(deliveries, parsed.value.jobs);
    } catch {
      return undefined;
    }
  }

  /** The answer's states of the asked deliveries, by job id; the rest is ignored. */
  #statesOf(
    deliveries: readonly Delivery[],
    jobs: readonly RemoteAttemptStatus[],
  ): Map<string, RemoteAttemptStatus> {
    const states = new Map<string, RemoteAttemptStatus>();
    for (const entry of jobs) {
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
  }

  /** What a non-200 answer means for the attempt. */
  #statusFailure(response: Response, text: string): TryFailure {
    const { status } = response;
    const problem = problemOf(text);
    const answer = problem === undefined ? `${status}` : `${status} ${problem}`;
    if (status === 401 || status === 403) {
      // An executor's refusal of a signature is a 401 naming why; any other
      // 401 or 403 is somebody else's, such as a gateway before it.
      if (problem !== undefined && SIGNATURE_PROBLEMS.has(problem)) {
        return {
          kind: "refused",
          status,
          problem,
          reason: `it refused the worker's signature (${answer}): check that both sides have the same secret and that their clocks agree`,
        };
      }
      return {
        kind: "refused",
        status,
        ...(problem === undefined ? {} : { problem }),
        reason: `something in front of it refused the request (${answer}), not its signature check, whose 401 names a reason: check the credentials a gateway or proxy before it needs, such as the provider's headers`,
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
      // `createdAt` tells two jobs that share an id apart: a job re-added
      // under a finished one's id is another attempt, not a redelivery.
      // `attemptResets` tells a retried job's attempts from the ones a retry
      // with `resetAttempts` numbered from 0 again.
      idempotencyKey: `${this.#worker.namespace}:${this.#worker.queue}:${record.id}:${record.createdAt}:${record.attemptResets ?? 0}:${record.attemptsMade}`,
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
    attempt: EndpointAttempt,
    outcome: SettledOutcome,
  ): Promise<JsonValue | undefined> {
    const { job } = attempt;
    for (const entry of outcome.logs ?? []) {
      await job.log(entry.line);
    }
    const progress = readRunProgress(outcome.progress);
    if (progress !== undefined) {
      await job.updateProgress(progress);
    }
    if (outcome.op === "result") {
      return outcome.result;
    }
    const error = deserializeError(readRemoteError(outcome.error));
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
    // `failed`: the status decides, never the error's name. An error the
    // handler named `UnrecoverableJobError` but the executor reported as
    // `failed` is retried.
    throw markRetryable(error);
  }

  /**
   * The binding the HTTP exchange keeps to: the target's, with `"sse"` read
   * as `"http-stream"`, what the worker falls back to when sessions cannot
   * be held.
   */
  get #exchangeBinding(): "http" | "http-stream" | undefined {
    const binding = this.#target.binding;
    return binding === "sse" ? "http-stream" : binding;
  }

  /** Whether attempts are sent for a streamed answer under this handshake. */
  #streams(handshake: Handshake): boolean {
    if (this.#transport.sessions()) {
      // A session reports as the attempt runs, whatever the binding says.
      return true;
    }
    if (
      this.#exchangeBinding === "http" ||
      !handshake.stream ||
      !this.#transport.streams()
    ) {
      return false;
    }
    return this.#exchangeBinding === "http-stream" || this.#buffered !== true;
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
      this.#exchangeBinding === "http" ||
      !handshake.stream ||
      !this.#canaries(handshake) ||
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
   * arrived as they were sent, and how it went. A path that held them makes
   * the worker ask for unary answers (unless the target insists on
   * `http-stream`), and says so; one found live again ends that.
   */
  async #probeStream(handshake: Handshake): Promise<void> {
    const run = await this.#prove(handshake).catch(() => undefined);
    if (run === undefined || !run.ok) {
      // No answer to go by: keep streaming; an attempt left unconfirmed
      // asks again.
      this.#buffered ??= false;
    }
    this.#healthChanged();
  }

  /** Records what a streamed canary found of the path. */
  #noteBuffering(held: boolean): void {
    const was = this.#buffered;
    this.#buffered = held;
    if (this.#buffered && was !== true) {
      this.#worker.logger.warn(
        this.#exchangeBinding === "http-stream"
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
   * One canary, shared by everything that asks at once, its result kept as
   * the health's evidence: streamed when the answers stream (which is also
   * the buffering probe), else answered once.
   */
  #prove(handshake: Handshake): Promise<CanaryOutcome> {
    this.#canaryRun ??= (async () => {
      const streamed =
        this.#exchangeBinding !== "http" &&
        handshake.stream &&
        this.#transport.streams();
      if (streamed) {
        this.#probedAt = handshake.at;
      }
      const run = await this.#canary(handshake, streamed);
      if (!run.skipped) {
        this.#health.canary = {
          at: Date.now(),
          ok: run.ok,
          latencyMs: run.latencyMs,
          ...(run.detail === undefined ? {} : { detail: run.detail }),
        };
      }
      if (streamed && run.ok) {
        this.#noteBuffering(run.held === true);
      }
      return run;
    })().finally(() => {
      this.#canaryRun = undefined;
    });
    return this.#canaryRun;
  }

  /** Says once that a canary failure stops the work. */
  #warnCanary(detail: string): void {
    if (this.#warned.has("canary")) {
      return;
    }
    this.#warned.add("canary");
    this.#worker.logger.warn(
      `The remote executor at ${this.#origin} failed its canary: ${detail}. It takes no work until a canary passes`,
      { endpoint: this.#origin },
    );
  }

  /**
   * One canary: a synthetic invoke of `bun-jobs:canary`, whose handler
   * sends three progress values 100 ms apart, runs the author's checks and
   * echoes the nonce. It passes when the nonce comes back and every check
   * passes; streamed, it also says whether the progress arrived apart.
   */
  async #canary(
    handshake: Handshake,
    streamed: boolean,
  ): Promise<CanaryOutcome> {
    const timeoutMs = this.#target.health.canaryTimeoutMs;
    const started = performance.now();
    const elapsed = (): number => Math.round(performance.now() - started);
    const now = Date.now();
    const id = requestId("inv");
    const nonce = crypto.randomUUID();
    const fence = `canary:${now}`;
    const jobId = `canary-${id}`;
    const envelope: InvokeEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "invoke",
      id,
      kind: "job",
      now,
      deadlineAt: now + timeoutMs,
      namespace: this.#worker.namespace,
      queue: this.#worker.queue,
      worker: { id: this.#worker.workerId, key: this.#worker.workerKey },
      jobs: [
        {
          id: jobId,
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
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([this.#closed.signal, timeout]);
    const failed = (detail: string): CanaryOutcome => ({
      ok: false,
      latencyMs: elapsed(),
      detail,
      ...(timeout.aborted ? { timedOut: true } : {}),
    });
    /** What the outcome says, once one came. */
    const judge = (
      outcome: RemoteOutcome | undefined,
      held?: boolean,
    ): CanaryOutcome => {
      if (outcome === undefined) {
        return failed(
          timeout.aborted
            ? `no answer within ${timeoutMs}ms`
            : "its answer has no outcome for the canary",
        );
      }
      if (outcome.op === "rejected") {
        return outcome.code === "BUSY" || outcome.code === "DRAINING"
          ? { ok: false, skipped: true, latencyMs: elapsed() }
          : failed(`it turned the canary away (${outcome.code})`);
      }
      if (outcome.op === "fail") {
        return failed(
          `the canary failed: ${outcome.error?.message ?? outcome.status ?? "no detail"}`,
        );
      }
      const result = readCanaryAnswer(outcome.result);
      if (result.nonce !== nonce) {
        return failed("the canary's answer does not echo its nonce");
      }
      const failing = result.checks.filter((check) => check.status !== "pass");
      if (failing.length > 0) {
        return failed(`its check ${checksText(failing)} failed`);
      }
      return {
        ok: true,
        latencyMs: elapsed(),
        ...(held === undefined ? {} : { held }),
      };
    };
    if (this.#transport.sessions()) {
      let outcome: RemoteOutcome | undefined;
      let end: StreamEnd;
      try {
        end = await this.#pool().invoke(
          envelope,
          new Map([
            [
              jobId,
              {
                fence,
                accepted: () => {},
                progress: async () => {},
                log: async () => {},
                outcome: (answer) => {
                  outcome = answer;
                },
              } satisfies StreamJob,
            ],
          ]),
          signal,
        );
      } catch (error) {
        return failed(
          timeout.aborted
            ? `no answer within ${timeoutMs}ms`
            : `no session could carry it: ${messageOf(error)}`,
        );
      }
      if (outcome === undefined && end.kind === "refused") {
        return { ...failed(end.reason), refused: true };
      }
      if (outcome === undefined && end.kind !== "complete") {
        return failed(
          timeout.aborted
            ? `no answer within ${timeoutMs}ms`
            : end.kind === "closed"
              ? `it closed the session (${end.code})`
              : `its session was cut: ${end.reason}`,
        );
      }
      return judge(outcome, false);
    }
    let response: Response;
    try {
      response = await this.#transport.exchange("invoke", {
        method: "POST",
        signal,
        headers: {
          ...this.#target.headers,
          "content-type": "application/json",
          ...(streamed ? { accept: STREAM_ACCEPT } : {}),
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
    } catch (error) {
      if (error instanceof TransportFailed) {
        if (error.failure.kind === "refused") {
          this.#trip(
            error.failure.reason,
            error.failure.status,
            error.failure.problem,
          );
          return { ...failed(error.failure.reason), refused: true };
        }
        return failed(error.failure.reason);
      }
      return failed(
        timeout.aborted
          ? `no answer within ${timeoutMs}ms`
          : `the request failed: ${messageOf(error)}`,
      );
    }
    const format =
      response.status === 200
        ? streamFormatOf(response.headers.get("content-type"))
        : null;
    if (format !== null) {
      const progress: number[] = [];
      let resultAt: number | undefined;
      let outcome: RemoteOutcome | undefined;
      const end = await readInvokeStream(response, {
        sid: id,
        keys: this.#keys,
        mac: nodeHmacSha256,
        format,
        window: new TextFrameWindow(),
        livenessTimeoutMs: this.#target.livenessTimeoutMs,
        jobs: new Map([
          [
            jobId,
            {
              fence,
              accepted: () => {},
              progress: async () => {
                progress.push(Date.now());
              },
              log: async () => {},
              outcome: (answer) => {
                resultAt = Date.now();
                outcome = answer;
              },
            } satisfies StreamJob,
          ],
        ]),
      });
      if (end.kind === "refused") {
        this.#trip(end.reason, 200, "SIGNATURE_INVALID");
        return { ...failed(end.reason), refused: true };
      }
      this.#lastSeenAt = Date.now();
      return judge(
        outcome,
        resultAt === undefined ? undefined : heldTogether(progress, resultAt),
      );
    }
    let text: string;
    try {
      text = await readAnswer(response);
    } catch (error) {
      return failed(`its answer could not be read: ${messageOf(error)}`);
    }
    if (response.status !== 200) {
      const failure = this.#statusFailure(response, text);
      if (failure.kind === "refused") {
        this.#trip(failure.reason, failure.status, failure.problem);
        return { ...failed(failure.reason), refused: true };
      }
      return failure.busy === true
        ? { ok: false, skipped: true, latencyMs: elapsed() }
        : failed(failure.reason);
    }
    const verified = await verifyEnvelopeWith(
      nodeHmacSha256,
      text,
      response.headers.get(REMOTE_HEADERS.signature),
      { direction: "response", secret: this.#target.secret },
    );
    if (!verified.ok) {
      const reason = `its answer's signature does not verify (${verified.code}): the two sides do not share the key, or something on the way changed the answer`;
      this.#trip(reason, 200, verified.code);
      return { ...failed(reason), refused: true };
    }
    let parsed: ReturnType<typeof parseRemoteResponse>;
    try {
      parsed = parseRemoteResponse(parseJson(text));
    } catch {
      parsed = { ok: false, issues: [{ path: "", message: "Not valid JSON" }] };
    }
    if (
      !parsed.ok ||
      parsed.value.op !== "invoke-result" ||
      parsed.value.id !== id
    ) {
      return failed("its answer to the canary is not its invoke result");
    }
    this.#lastSeenAt = Date.now();
    if (parsed.value.capacity !== undefined) {
      this.#health.capacity = parsed.value.capacity;
    }
    return judge(
      parsed.value.outcomes.find((candidate) => candidate.job === jobId),
    );
  }

  /** Starts the periodic canary and the readiness question, once proven. */
  #arm(handshake: Handshake): void {
    const { canaryIntervalMs, readinessIntervalMs, probePlatform } =
      this.#target.health;
    if (
      this.#canaryTimer === undefined &&
      canaryIntervalMs > 0 &&
      this.#canaries(handshake)
    ) {
      this.#canaryTimer = setInterval(() => {
        void this.#periodicCanary();
      }, canaryIntervalMs);
      this.#canaryTimer.unref?.();
    }
    if (
      this.#readinessTimer === undefined &&
      readinessIntervalMs > 0 &&
      (handshake.health || probePlatform)
    ) {
      // Without a canary, readiness is the only evidence: ask at once.
      this.#scheduleReadiness(
        this.#canaries(handshake) ? readinessIntervalMs : 0,
      );
    }
  }

  /**
   * The periodic canary. One failure is `degraded`, and counts as a
   * transport failure; two in a row, or one that times out, open the
   * breaker. Running attempts carry on.
   */
  async #periodicCanary(): Promise<void> {
    const handshake = this.#handshake;
    if (
      handshake === undefined ||
      this.#open !== undefined ||
      this.#closed.signal.aborted ||
      // One still running counts once: a tick during it is skipped.
      this.#canaryRun !== undefined
    ) {
      return;
    }
    const run = await this.#prove(handshake);
    if (run.skipped === true || this.#closed.signal.aborted) {
      return;
    }
    if (run.ok) {
      this.#health.canaryFailures = 0;
      this.#recovered("canary");
      this.#healthChanged();
      return;
    }
    this.#health.canaryFailures += 1;
    const detail = run.detail ?? "no detail";
    if (run.refused !== true) {
      this.#failed(`its canary failed: ${detail}`, null);
    }
    if (run.timedOut === true || this.#health.canaryFailures >= 2) {
      this.#proven = false;
      this.#warnCanary(detail);
      this.#trip(
        run.timedOut === true
          ? `its canary timed out: ${detail}`
          : `its canary failed twice in a row, the last: ${detail}`,
        null,
      );
    }
    this.#healthChanged();
  }

  /** Asks the readiness question after `ms`, then again on its interval. */
  #scheduleReadiness(ms: number): void {
    clearTimeout(this.#readinessTimer);
    this.#readinessTimer = setTimeout(() => {
      void this.#readiness().finally(() => {
        if (this.#closed.signal.aborted) {
          return;
        }
        const interval = this.#target.health.readinessIntervalMs;
        this.#scheduleReadiness(
          this.#health.notReady === undefined
            ? interval
            : Math.min(interval, NOT_READY_RECHECK_MS),
        );
      });
    }, ms);
    this.#readinessTimer.unref?.();
  }

  /**
   * Asks the executor whether it is ready (its `health` operation), and the
   * platform when `probePlatform` is on. An executor that says it is not
   * gets no new attempts until it says it is; neither answer counts as a
   * failure.
   */
  async #readiness(): Promise<void> {
    const handshake = this.#handshake;
    if (handshake === undefined || this.#closed.signal.aborted) {
      return;
    }
    if (handshake.health && this.#open === undefined) {
      const answer = await this.#askHealth(handshake);
      if (answer !== undefined) {
        this.#health.answered = true;
        if (answer.capacity !== undefined) {
          this.#health.capacity = answer.capacity;
        }
        const failing = (answer.checks ?? []).filter(
          (check) => check.status !== "pass",
        );
        // A full executor is busy, not unready: its BUSY answers pace the
        // attempts. A failing check, or refusing with slots free (draining),
        // is not ready.
        const reason =
          failing.length > 0
            ? `${checksText(failing)} failing`
            : !answer.ok &&
                answer.capacity !== undefined &&
                answer.capacity.inFlight < answer.capacity.max
              ? "draining"
              : undefined;
        if (reason !== undefined) {
          if (!this.#warned.has("readiness")) {
            this.#warned.add("readiness");
            this.#worker.logger.warn(
              `The remote executor at ${this.#origin} says it is not ready (${reason}): no new attempts go to it until it is`,
              { endpoint: this.#origin, reason },
            );
          }
          this.#health.notReady = reason;
        } else if (this.#health.notReady !== undefined) {
          this.#health.notReady = undefined;
          for (const waiter of this.#readyWaiters.splice(0)) {
            waiter();
          }
          this.#recovered("readiness");
        }
      }
    }
    if (this.#target.health.probePlatform) {
      const probe = await this.#transport.probe(this.#closed.signal);
      if (probe !== undefined) {
        this.#health.platform = { ...probe, at: Date.now() };
      }
    }
    this.#healthChanged();
  }

  /** The executor's verified answer to `health`, or `undefined` when there was none. */
  async #askHealth(handshake: Handshake): Promise<
    | {
        /** Ready for work. */
        ok: boolean;
        /** Its capacity. */
        capacity?: RemoteCapacity;
        /** The author's checks. */
        checks?: RemoteHealthCheck[];
      }
    | undefined
  > {
    if (this.#transport.sessions()) {
      const answer = await this.#sessions?.health(
        AbortSignal.any([
          this.#closed.signal,
          AbortSignal.timeout(SIDE_TIMEOUT),
        ]),
      );
      if (answer === undefined) {
        return undefined;
      }
      this.#lastSeenAt = Date.now();
      this.#health.rttMs = answer.rttMs;
      return answer;
    }
    const envelope: HealthEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "health",
      id: requestId("hl"),
      at: Date.now(),
    };
    const body = JSON.stringify(envelope);
    const started = performance.now();
    try {
      const response = await this.#transport.exchange("health", {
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
      const parsed = parseRemoteResponse(parseJson(text));
      if (
        !parsed.ok ||
        parsed.value.op !== "health-result" ||
        parsed.value.id !== envelope.id
      ) {
        return undefined;
      }
      this.#lastSeenAt = Date.now();
      this.#health.rttMs = Math.round(performance.now() - started);
      return parsed.value;
    } catch {
      return undefined;
    }
  }

  /** Waits until the executor says it is ready again, or the attempt ends. */
  async #whenReady(signal: AbortSignal): Promise<void> {
    if (this.#health.notReady === undefined) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      // Each names the other: `done` is assigned once `onAbort` exists.
      let done: () => void = resolve;
      const onAbort = (): void => {
        this.#readyWaiters = this.#readyWaiters.filter(
          (waiter) => waiter !== done,
        );
        reject(reasonOf(signal));
      };
      done = (): void => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      if (signal.aborted) {
        reject(reasonOf(signal));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      this.#readyWaiters.push(done);
    });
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
        // A path that holds the stream back sends nothing until the end:
        // silence there is not a cut.
        ...(this.#buffered === true
          ? {}
          : {
              livenessTimeoutMs: this.#target.livenessTimeoutMs,
              attemptSilenceMs: this.#target.attemptSilenceMs,
            }),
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
      // The re-attach and the status question go out together, and each may
      // wait one keepalive interval: a live executor answers both at once,
      // and a frozen one (a stopped process whose connections the kernel
      // still accepts) answers neither, so the attempt is known to be lost
      // one interval after the cut.
      const by = Date.now() + this.#target.keepaliveMs;
      const asked = handshake.status
        ? this.#askStatus(live, handshake, this.#target.keepaliveMs)
        : undefined;
      if (handshake.resume && rejoins < this.#target.attempts) {
        rejoins += 1;
        const again = await this.#rejoin(
          sid,
          window.delivered,
          handshake,
          signal,
          by,
        );
        if (again !== undefined) {
          response = again.response;
          format = again.format;
          continue;
        }
      }
      await this.#lost(
        live,
        {
          kind: "retry",
          status: null,
          reason: `its stream was cut: ${end.reason}`,
        },
        true,
        asked ?? Promise.resolve(undefined),
      );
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
    by: number,
  ): Promise<{ response: Response; format: StreamFormat } | undefined> {
    const id = requestId("ra");
    const last = String(after);
    // Only the wait for the answer's head is bounded: the stream it opens
    // then runs as long as the attempt does, under the attempt's signal.
    const answered = new AbortController();
    const deadline = setTimeout(
      () => {
        answered.abort(new Error("No answer to the re-attach in time"));
      },
      Math.max(0, by - Date.now()),
    );
    try {
      const response = await this.#transport.exchange("reattach", {
        method: "GET",
        search: { [REATTACH_QUERY]: sid },
        signal: AbortSignal.any([signal, answered.signal]),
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
    } finally {
      clearTimeout(deadline);
    }
  }

  /** What one delivery hears from a stream. */
  #streamJob(entry: Delivery): StreamJob {
    const { job, record } = entry.attempt;
    /** Whether the newest progress frame was recorded: the outcome's progress is then that value. */
    let progressed = false;
    const quietly = async <TDone>(
      work: () => Promise<TDone>,
    ): Promise<void> => {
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
      progress: (message) => {
        const progress = readRunProgress(message.progress);
        if (progress === undefined) {
          // A progress value of no shape a job takes is not recorded, so the
          // outcome's own value is the one to apply.
          progressed = false;
          return Promise.resolve();
        }
        return quietly(async () => {
          // A value the store refused leaves the outcome's to record.
          progressed = false;
          await job.updateProgress(progress);
          progressed = true;
        });
      },
      log: (message) => quietly(() => job.log(message.message)),
      ...(entry.attempt.messages === undefined
        ? {}
        : {
            message: (data: JsonValue) => {
              if (!entry.done) {
                entry.attempt.messages?.received(data);
              }
            },
            opened: (post: <TMessage>(data: TMessage) => boolean) =>
              entry.attempt.messages?.opened(post),
          }),
      silent: () => {
        void this.#lost(
          [entry],
          {
            kind: "retry",
            status: 200,
            reason: `the executor confirmed the job, then left it out of its heartbeats for ${this.#target.attemptSilenceMs}ms`,
          },
          false,
        );
      },
      outcome: (outcome) => {
        if (outcome.op === "rejected") {
          entry.finish({
            kind: "rejected",
            code: outcome.code,
            ...(outcome.retryAfterMs === undefined
              ? {}
              : { retryAfterMs: outcome.retryAfterMs }),
          });
        } else if (progressed) {
          // The frames carried its progress already: the outcome's own value
          // is the last of them, and applying it again would be heard twice.
          const { progress: _applied, ...rest } = outcome;
          entry.finish({ kind: "outcome", outcome: rest });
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
          outcome: this.#retained(entry, known.outcome),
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
  async #cancel<TReason>(
    record: JobRecord,
    handshake: Handshake,
    reason: TReason,
  ): Promise<void> {
    if (!handshake.cancel) {
      return;
    }
    const name = reason instanceof Error ? reason.name : "";
    const jobs = [
      {
        queue: { ns: this.#worker.namespace, queue: this.#worker.queue },
        job: record.id,
        attempt: record.attemptsMade,
      },
    ];
    const why =
      name === "JobTimeoutError" || name === "TimeoutError"
        ? "timeout"
        : name === "LockLostError"
          ? "lock-lost"
          : name === "WorkerClosedError"
            ? "closing"
            : "cancelled";
    if (this.#transport.sessions()) {
      this.#sessions?.cancel(jobs, why);
      return;
    }
    const body = JSON.stringify({
      v: WORKER_PROTOCOL_VERSION,
      op: "cancel",
      id: requestId("can"),
      jobs,
      reason: why,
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
    if (this.#runs) {
      return await this.#readyForRun(signal, fresh);
    }
    for (;;) {
      if (this.#open !== undefined) {
        await this.#waitForBreaker(signal);
        continue;
      }
      const cached = this.#handshake;
      if (
        !fresh &&
        cached !== undefined &&
        this.#proven &&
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

  /**
   * The handshake for a run, which waits for nothing: an open breaker whose
   * probe is not due, a probe that fails, a handshake that fails and a canary
   * that fails each end the run at once with `RemoteEndpointError`. A probe
   * that is due runs first, so a runner finds a recovered executor on its
   * next run.
   */
  async #readyForRun(signal: AbortSignal, fresh: boolean): Promise<Handshake> {
    if (this.#open !== undefined) {
      if (this.#open.until <= Date.now() || this.#probing !== undefined) {
        this.#probing ??= this.#probe().finally(() => {
          this.#probing = undefined;
        });
        await untilAborted(this.#probing, signal);
      }
      const open = this.#open;
      if (open !== undefined) {
        throw new RemoteEndpointError(
          `The remote executor at ${this.#origin} is unreachable (${open.reason}), so the run was not sent`,
          { status: null },
          { endpoint: this.#origin },
        );
      }
    }
    const cached = this.#handshake;
    if (
      !fresh &&
      cached !== undefined &&
      this.#proven &&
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
      if (error instanceof RemoteEndpointError) {
        throw error;
      }
      throw new RemoteEndpointError(
        `The remote executor at ${this.#origin} could not be reached, so the run was not sent: ${messageOf(error)}`,
        { status: null },
        { endpoint: this.#origin },
        { cause: error },
      );
    }
  }

  /**
   * Waits while the breaker is open, and runs its probe when it is due. Gives
   * up with {@link UnsentOnClose} once the worker begins to close.
   */
  async #waitForBreaker(signal: AbortSignal): Promise<void> {
    const open = this.#open;
    if (open === undefined) {
      return;
    }
    const parked = this.#parked.signal;
    if (parked.aborted) {
      throw reasonOf(parked);
    }
    const either = AbortSignal.any([signal, parked]);
    try {
      const due = open.until - Date.now();
      if (due > 0 && this.#probing === undefined) {
        await wait(due, either);
      }
      this.#probing ??= this.#probe().finally(() => {
        this.#probing = undefined;
      });
      await untilAborted(this.#probing, either);
    } catch (error) {
      if (!signal.aborted && parked.aborted) {
        throw reasonOf(parked);
      }
      throw error;
    }
  }

  /** The breaker's half-open probe: a fresh handshake. */
  async #probe(): Promise<void> {
    try {
      const handshake = await this.#shake();
      this.#handshake = handshake;
      this.#open = undefined;
      this.#failures = 0;
      this.#healthChanged();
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
    let shape: "exchange" | "session";
    try {
      shape = await this.#transport.shape();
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
      throw error;
    }
    return await this.#settle(
      shape === "session"
        ? await this.#sessionShake()
        : await this.#httpShake(),
    );
  }

  /** The session pool, made on first use. */
  #pool(): EndpointSessions {
    this.#sessions ??= new EndpointSessions({
      transport: this.#transport,
      keys: this.#keys,
      count: this.#target.sessions,
      worker: { id: this.#worker.workerId, key: this.#worker.workerKey },
      keepaliveMs: this.#target.keepaliveMs,
      livenessTimeoutMs: this.#target.livenessTimeoutMs,
      attemptSilenceMs: this.#target.attemptSilenceMs,
      resumeWindowMs: this.#target.resumeWindowMs,
      logger: this.#worker.logger,
      ...(this.#target.listen === undefined
        ? {}
        : { reverse: true, onCapacity: () => this.#capacityRose() }),
    });
    return this.#sessions;
  }

  /** The handshake over a session: the executor's verified `welcome`. */
  async #sessionShake(): Promise<Handshake> {
    let welcome;
    try {
      welcome = await this.#pool().ready(
        AbortSignal.any([
          this.#closed.signal,
          AbortSignal.timeout(this.#timeout() ?? 10_000),
        ]),
      );
    } catch (error) {
      if (error instanceof TransportFailed) {
        const failure = error.failure;
        if (failure.kind === "refused") {
          this.#trip(failure.reason, failure.status, failure.problem);
        } else if (failure.busy !== true) {
          this.#failed(
            `the session failed to open: ${failure.reason}`,
            failure.status,
            failure.problem,
          );
        }
        throw new TransientHandshake(failure.reason);
      }
      const reason = messageOf(error);
      if (error instanceof SessionRefused && error.refused) {
        this.#trip(reason, null, error.code ?? "SIGNATURE_INVALID");
      } else {
        this.#failed(`the session failed to open: ${reason}`, null);
      }
      throw new TransientHandshake(reason);
    }
    // A session cannot be held back on the way: it reports as it runs.
    this.#buffered = false;
    const limits = this.#transport.reconcile({
      maxDurationMs: welcome.maxDurationMs,
      maxBodyBytes: welcome.maxMessageBytes ?? 1024 * 1024,
    });
    return {
      protocol: welcome.protocol,
      name: welcome.name,
      runtime: welcome.runtime,
      names: welcome.names,
      runners:
        welcome.features?.run === undefined
          ? undefined
          : (welcome.runners ?? []),
      maxBatch: welcome.maxBatch,
      maxDurationMs: limits.maxDurationMs,
      maxBodyBytes: limits.maxBodyBytes,
      // A session carries all of these by definition.
      cancel: true,
      status: true,
      stream: true,
      resume: false,
      canary: welcome.features?.canary !== undefined,
      health: welcome.features?.health !== undefined,
      at: Date.now(),
    };
  }

  /** The handshake over HTTP: a signed `GET`. */
  async #httpShake(): Promise<Handshake> {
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
      const parsed = parseRemoteResponse(parseJson(text));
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
      runners:
        document.features?.run === undefined
          ? undefined
          : (document.runners ?? []),
      maxBatch: document.maxBatch,
      maxDurationMs: limits.maxDurationMs,
      maxBodyBytes: limits.maxBodyBytes,
      cancel: document.features?.cancel !== undefined,
      status: document.features?.["attempt-status"] !== undefined,
      stream: document.features?.["progress-stream"] !== undefined,
      resume: document.features?.["stream-resume"] !== undefined,
      canary: document.features?.canary !== undefined,
      health: document.features?.health !== undefined,
      at: Date.now(),
    };
    if (this.#exchangeBinding === "http-stream" && !this.#transport.streams()) {
      const reason = `its transport (${this.#transport.binding()}) cannot carry a streamed answer, and the target's binding is "http-stream": set binding "http", or use a provider whose facet streams`;
      this.#trip(reason, null);
      throw new TransientHandshake(reason);
    }
    if (this.#exchangeBinding === "http-stream" && !handshake.stream) {
      const reason =
        'it does not stream its answers (its handshake does not advertise progress-stream), and the target\'s binding is "http-stream": set binding "http", or use an executor that streams';
      this.#trip(reason, 200);
      throw new TransientHandshake(reason);
    }
    return handshake;
  }

  /** What every handshake ends with: kept, proved by a canary when due, and announced. */
  async #settle(handshake: Handshake): Promise<Handshake> {
    this.#handshake = handshake;
    this.#lastSeenAt = handshake.at;
    if (!this.#proven) {
      // A canary before any attempt: after the first handshake, and after
      // any that follows the worker ceasing to trust the executor.
      if (this.#canaries(handshake)) {
        const run = await this.#prove(handshake);
        if (!run.ok && run.skipped !== true) {
          const detail = run.detail ?? "no detail";
          this.#warnCanary(detail);
          if (run.timedOut === true) {
            // A canary that times out opens the breaker at once, before
            // work as when periodic: retrying it would cost a timeout each.
            this.#trip(`its canary timed out: ${detail}`, null);
          } else if (run.refused !== true) {
            this.#failed(`its canary failed: ${detail}`, null);
          }
          this.#healthChanged();
          throw new TransientHandshake(`its canary failed: ${detail}`);
        }
        if (run.ok) {
          this.#recovered("canary");
        }
      }
      this.#proven = true;
      this.#arm(handshake);
    }
    if (this.#open === undefined) {
      this.#failures = 0;
    }
    this.#healthChanged();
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
    // The half-open probe is a canary: the next handshake proves it again.
    this.#proven = false;
    this.#healthChanged();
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

/**
 * A progress value an outcome or a stream carried, when it is one a job
 * takes (a number or an object); `undefined` for anything else.
 */
function readRunProgress(
  value: JsonValue | undefined,
): RunProgress | undefined {
  return typeof value === "number" || isJsonObject(value) ? value : undefined;
}

/**
 * A remote error as `deserializeError` takes it: its `cause` kept only when
 * it is itself an error's JSON (a `name` and a `message`).
 */
function readRemoteError(error: RemoteError): SerializedError {
  const cause = readErrorJson(error.cause);
  return {
    name: error.name,
    message: error.message,
    ...(error.code === undefined ? {} : { code: error.code }),
    ...(error.stack === undefined ? {} : { stack: error.stack }),
    ...(error.data === undefined ? {} : { data: error.data }),
    ...(cause === undefined ? {} : { cause }),
  };
}

/** An error's JSON (a string `name` and `message`), or `undefined` for anything else. */
function readErrorJson(
  value: JsonValue | undefined,
): SerializedError | undefined {
  if (
    !isJsonObject(value) ||
    typeof value.name !== "string" ||
    typeof value.message !== "string"
  ) {
    return undefined;
  }
  const { name, message, code, stack, data } = value;
  const cause = readErrorJson(value.cause);
  return {
    name,
    message,
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    ...(typeof stack === "string" ? { stack } : {}),
    ...(isJsonObject(data) ? { data } : {}),
    ...(cause === undefined ? {} : { cause }),
  };
}

/**
 * A canary's answer: the nonce it echoed, and its checks. A check without a
 * string `id` is named `"unnamed"`, and any status other than `"pass"` reads
 * as `"fail"`.
 */
function readCanaryAnswer(value: JsonValue | undefined): {
  /** The nonce the executor echoed, when it did. */
  nonce: JsonValue | undefined;
  /** Its checks, in order. */
  checks: RemoteHealthCheck[];
} {
  if (!isJsonObject(value)) {
    return { nonce: undefined, checks: [] };
  }
  const listed = Array.isArray(value.checks) ? value.checks : [];
  const checks = listed.map((check): RemoteHealthCheck => {
    const id =
      isJsonObject(check) && typeof check.id === "string"
        ? check.id
        : "unnamed";
    const status =
      isJsonObject(check) && check.status === "pass" ? "pass" : "fail";
    const detail =
      isJsonObject(check) && typeof check.detail === "string"
        ? check.detail
        : undefined;
    return { id, status, ...(detail === undefined ? {} : { detail }) };
  });
  return { nonce: value.nonce, checks };
}

/** Failing author checks, for a message: `gpu (no device)`, joined. */
function checksText(checks: readonly RemoteHealthCheck[]): string {
  return checks
    .map((check) =>
      check.detail === undefined ? check.id : `${check.id} (${check.detail})`,
    )
    .join(", ");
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

/**
 * Ends an attempt that was waiting for the executor to become usable when the
 * worker began to close. The executor never saw it, so the worker records
 * nothing: the job's lock lapses and the stalled sweep returns it to the
 * queue, as it does for a claimed job the closing worker never started.
 */
export class UnsentOnClose extends Error {
  override readonly name = "UnsentOnClose";
}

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
