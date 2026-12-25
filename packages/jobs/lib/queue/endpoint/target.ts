/**
 * The `"endpoint"` target: a worker whose attempts run on a remote executor,
 * one signed HTTP request per attempt (the `http` binding).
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
import type {
  HandshakeEnvelope,
  InvokeEnvelope,
  RemoteOutcome,
} from "../../remote/types";
import type { Logger } from "../../shared/logger";
import type { RunProgress } from "../../shared/progress";
import type { WorkerTargetInfo } from "../../shared/workers";
import type {
  WorkerTargetAttempt,
  WorkerTargetExecutor,
} from "../workerTarget";
import type { SerializedError } from "@bunnery/common";
import { Buffer } from "node:buffer";
import { deserializeError } from "@bunnery/common";
import {
  REMOTE_HEADERS,
  WORKER_PROTOCOL_VERSION,
} from "../../remote/constants";
import { nodeHmacSha256 } from "../../remote/host/mac";
import { parseRemoteResponse } from "../../remote/schemas";
import {
  keysOf,
  signEnvelopeWith,
  verifyEnvelopeWith,
} from "../../remote/signing";
import {
  ConfigError,
  HandlerNotFoundError,
  RemoteEndpointError,
  RemoteMessageTooLargeError,
  UnrecoverableJobError,
} from "../../shared/errors";

/**
 * A remote executor, reached over HTTP: each attempt is one signed `POST`
 * to `url`, answered by the executor's outcome for the job.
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
   */
  url: string;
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

/** An `"endpoint"` target after validation, with its defaults. Internal. */
export interface ResolvedEndpointTarget {
  /** The executor's URL, parsed. */
  url: URL;
  /** The origin alone, as the record shows it. */
  origin: string;
  /** The secret, as a rotation list. */
  secret: readonly string[];
  /** The invoke timeout, or `undefined` for the executor's `maxDurationMs`. */
  timeout: number | undefined;
  /** The in-flight bound, or `undefined` for the worker's concurrency. */
  maxInFlight: number | undefined;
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
  "secret",
  "timeout",
  "maxInFlight",
  "names",
  "introspectTtl",
  "headers",
  "transportRetry",
]);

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

  if (typeof target.url !== "string" || target.url.length === 0) {
    throw new ConfigError(
      'target { kind: "endpoint" } needs a url: the remote executor\'s address, e.g. "https://worker.example.com/jobs"',
      { target: "endpoint" },
    );
  }
  let url: URL;
  try {
    url = new URL(target.url);
  } catch {
    throw new ConfigError(
      `target { kind: "endpoint" } url is not a URL: ${JSON.stringify(target.url)}`,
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

  return {
    url,
    origin: url.origin,
    secret: secrets,
    timeout:
      target.timeout === undefined
        ? undefined
        : positive(target.timeout, "timeout"),
    maxInFlight:
      target.maxInFlight === undefined
        ? undefined
        : positive(target.maxInFlight, "maxInFlight"),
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
/** How long a best-effort `cancel` may take, in ms. */
const CANCEL_TIMEOUT = 2_000;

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
  /** The longest one invoke may run there, in ms. */
  maxDurationMs: number;
  /** The largest request body it accepts, in bytes. */
  maxBodyBytes: number;
  /** Whether it advertised `cancel`. */
  cancel: boolean;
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
      /** An overloaded executor: retried, never counted. */
      busy?: boolean;
      /** The executor's own wait before a retry, in ms. */
      retryAfterMs?: number;
      /** The transport error, if one was thrown. */
      cause?: unknown;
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

/** The breaker's state while it is open. */
interface OpenBreaker {
  /** When the next probe may run, epoch ms. */
  until: number;
  /** The wait before the next probe, doubling. */
  cooldown: number;
  /** Why it opened, for the log. */
  reason: string;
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
 * Per attempt: the handshake (cached), then a signed `invoke` of the one job,
 * its answer verified before anything in it is believed, then the outcome
 * applied through the attempt's own `Job`. A transport failure is retried
 * with the same idempotency key. A refusal no retry can fix (a wrong key, a
 * missing route, a wrong method, an unsupported protocol) opens the breaker:
 * no attempt is sent and none fails while it is open; the attempts wait in
 * their claims, their leases renewed by the worker, until a probe succeeds.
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
  /** Aborted by `close()`, so nothing waits on a closed worker. */
  readonly #closed = new AbortController();

  constructor(
    /** The validated target. */
    target: ResolvedEndpointTarget,
    /** The worker it serves. */
    worker: EndpointWorker,
  ) {
    this.#target = target;
    this.#worker = worker;
  }

  /** The record's `remote` block: absent until the executor has answered once. */
  info(): WorkerTargetInfo["remote"] {
    const handshake = this.#handshake;
    if (handshake === undefined) {
      return undefined;
    }
    const names = this.#target.names ?? handshake.names;
    return {
      binding: "http",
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
    this.#closed.abort(new Error("The endpoint target is closed"));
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
        `The remote executor at ${this.#target.origin} has no handler for "${record.name}"`,
        { endpoint: this.#target.origin },
      );
    }
    const jobTimeout = record.opts.timeout;
    if (
      typeof jobTimeout === "number" &&
      jobTimeout > 0 &&
      jobTimeout > handshake.maxDurationMs
    ) {
      throw new UnrecoverableJobError(
        `Job ${record.id} ("${record.name}") has a ${jobTimeout}ms timeout, longer than the ${handshake.maxDurationMs}ms the remote executor at ${this.#target.origin} lets one invoke run`,
        {
          endpoint: this.#target.origin,
          timeout: jobTimeout,
          maxDurationMs: handshake.maxDurationMs,
        },
      );
    }

    let delivery = 0;
    for (;;) {
      handshake = await this.#ready(signal);
      const budget = this.#target.timeout ?? handshake.maxDurationMs;
      const started = Date.now();
      let last: TryFailure | undefined;

      for (let tries = 0; tries < this.#target.attempts; tries += 1) {
        if (tries > 0) {
          const backoff = Math.min(
            this.#target.maxDelay,
            last?.kind === "retry" && last.retryAfterMs !== undefined
              ? last.retryAfterMs
              : RETRY_BASE * 2 ** (tries - 1) * (0.5 + Math.random()),
          );
          if (Date.now() + backoff >= started + budget) {
            break;
          }
          await wait(backoff, signal);
        }
        const remaining = started + budget - Date.now();
        if (remaining <= 0) {
          break;
        }
        delivery += 1;
        const sent = await this.#send(
          attempt,
          handshake,
          delivery,
          remaining,
          signal,
        );
        if (sent.kind === "outcome") {
          this.#succeeded();
          return await this.#apply(attempt, sent.outcome);
        }
        last = sent;
        if (sent.kind === "refused") {
          this.#trip(sent.reason, sent.status, sent.problem);
          break;
        }
        if (sent.busy !== true) {
          this.#failed(sent.reason, sent.status, sent.problem);
          if (this.#open !== undefined) {
            break;
          }
        }
      }

      if (this.#open !== undefined) {
        // The breaker is open: wait in the claim for it to close, then start
        // a fresh round of tries. Nothing burns an attempt meanwhile.
        continue;
      }
      throw new RemoteEndpointError(
        last === undefined
          ? `The remote executor at ${this.#target.origin} did not answer within ${budget}ms`
          : `The remote executor at ${this.#target.origin} could not run the attempt: ${last.reason}`,
        last === undefined
          ? { status: null }
          : {
              status: last.status,
              ...(last.problem === undefined ? {} : { problem: last.problem }),
            },
        { endpoint: this.#target.origin, delivery },
        last?.kind === "retry" && last.cause !== undefined
          ? { cause: last.cause }
          : undefined,
      );
    }
  }

  /** Whether the executor runs this name, by the target's list or the handshake's. */
  #runs(handshake: Handshake, name: string): boolean {
    const names = this.#target.names ?? handshake.names;
    return names === undefined || names.includes("*") || names.includes(name);
  }

  /** One signed invoke of the attempt's job. */
  async #send(
    attempt: WorkerTargetAttempt,
    handshake: Handshake,
    delivery: number,
    remaining: number,
    signal: AbortSignal,
  ): Promise<{ kind: "outcome"; outcome: SettledOutcome } | TryFailure> {
    const { record } = attempt;
    const now = Date.now();
    const jobTimeout =
      typeof record.opts.timeout === "number" && record.opts.timeout > 0
        ? record.opts.timeout
        : undefined;
    const envelope: InvokeEnvelope = {
      v: WORKER_PROTOCOL_VERSION,
      op: "invoke",
      id: requestId("inv"),
      kind: "job",
      now,
      deadlineAt: now + Math.min(remaining, jobTimeout ?? remaining),
      namespace: this.#worker.namespace,
      queue: this.#worker.queue,
      worker: { id: this.#worker.workerId, key: this.#worker.workerKey },
      jobs: [this.#jobOf(record, delivery, jobTimeout)],
    };
    const body = JSON.stringify(envelope);
    const size = Buffer.byteLength(body);
    if (size > handshake.maxBodyBytes) {
      throw new RemoteMessageTooLargeError(size, handshake.maxBodyBytes, {
        endpoint: this.#target.origin,
        job: record.id,
      });
    }

    const deadline = AbortSignal.timeout(remaining);
    const fetchSignal = AbortSignal.any([signal, deadline]);
    let response: Response;
    let text: string;
    try {
      response = await fetch(this.#target.url, {
        method: "POST",
        redirect: "manual",
        signal: fetchSignal,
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
      text = await readAnswer(response);
    } catch (error) {
      if (signal.aborted) {
        await this.#cancel(attempt, handshake, signal.reason);
        throw signal.reason;
      }
      if (error instanceof RemoteMessageTooLargeError) {
        return {
          kind: "retry",
          status: null,
          reason: `its answer is larger than ${MAX_ANSWER_BYTES} bytes`,
          cause: error,
        };
      }
      return {
        kind: "retry",
        status: null,
        reason: deadline.aborted
          ? `no answer within ${remaining}ms`
          : `the request failed: ${messageOf(error)}`,
        cause: error,
      };
    }

    const { status } = response;
    if (status !== 200) {
      return this.#statusFailure(response, text);
    }

    const verified = await verifyEnvelopeWith(
      nodeHmacSha256,
      text,
      response.headers.get(REMOTE_HEADERS.signature),
      { direction: "response", secret: this.#target.secret },
    );
    if (!verified.ok) {
      return {
        kind: "refused",
        status,
        problem: verified.code,
        reason: `its answer's signature does not verify (${verified.code}): the two sides do not share the key, or something on the way changed the answer`,
      };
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
      return {
        kind: "retry",
        status,
        reason: !parsed.ok
          ? `its answer is not an invoke result (${parsed.issues.map((issue) => `${issue.path || "body"}: ${issue.message}`).join("; ")})`
          : "its answer belongs to another request",
      };
    }
    this.#lastSeenAt = Date.now();
    const outcome = parsed.value.outcomes.find(
      (entry) =>
        entry.job === record.id && entry.attempt === record.attemptsMade,
    );
    if (outcome === undefined) {
      return {
        kind: "retry",
        status,
        reason: "its answer has no outcome for the job",
      };
    }
    if (outcome.op === "rejected") {
      return {
        kind: "retry",
        status,
        problem: outcome.code,
        reason: `it turned the job away (${outcome.code})`,
        busy: true,
        ...(outcome.retryAfterMs === undefined
          ? {}
          : { retryAfterMs: outcome.retryAfterMs }),
      };
    }
    return { kind: "outcome", outcome };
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
        `The remote executor at ${this.#target.origin} refused the job's message as malformed: ${text.slice(0, 500)}`,
        { endpoint: this.#target.origin, status, problem },
      );
    }
    if (status === 413) {
      throw new RemoteMessageTooLargeError(
        null,
        this.#handshake?.maxBodyBytes ?? 1024 * 1024,
        {
          endpoint: this.#target.origin,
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
      fence: `${record.lockToken ?? ""}:${record.processedOn ?? 0}`,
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
        `The remote executor at ${this.#target.origin} has no handler for "${attempt.record.name}"`,
        { endpoint: this.#target.origin },
      );
    }
    if (outcome.status === "failed-fatal") {
      throw new UnrecoverableJobError(
        error.message,
        { endpoint: this.#target.origin, remoteError: error.name },
        { cause: error },
      );
    }
    throw error;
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
      await fetch(this.#target.url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(CANCEL_TIMEOUT),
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
      }).then((response) => response.body?.cancel());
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
      response = await fetch(this.#target.url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.any([
          this.#closed.signal,
          AbortSignal.timeout(this.#target.timeout ?? 10_000),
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
    const handshake: Handshake = {
      protocol,
      name: document.name,
      runtime: document.runtime,
      names: document.names,
      maxDurationMs: document.maxDurationMs,
      maxBodyBytes: document.maxBodyBytes ?? 1024 * 1024,
      cancel: document.features?.cancel !== undefined,
      at: Date.now(),
    };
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
        `The remote executor at ${this.#target.origin} answers again: attempts resume`,
        { endpoint: this.#target.origin, was: outage.reason },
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
        `The remote executor at ${this.#target.origin} still cannot be used: ${reason}. Next try in ${cooldown}ms`,
        {
          endpoint: this.#target.origin,
          status,
          ...(problem === undefined ? {} : { problem }),
        },
      );
      return;
    }
    this.#worker.logger.error(
      `The remote executor at ${this.#target.origin} cannot be used: ${reason}. Attempts wait in their claims, and are not failed, until it answers again`,
      {
        endpoint: this.#target.origin,
        status,
        ...(problem === undefined ? {} : { problem }),
      },
    );
  }

  /** Waits for a slot under `maxInFlight`. */
  async #acquire(signal: AbortSignal): Promise<void> {
    const max = this.#target.maxInFlight;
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

  /** Frees a slot, and hands it to the next waiting attempt. */
  #release(): void {
    this.#inFlight -= 1;
    this.#slots.shift()?.();
  }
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
