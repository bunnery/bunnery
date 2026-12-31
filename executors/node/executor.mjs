// A reference remote executor for @bunnery/jobs in plain Node.js: protocol
// version 1 over HTTP (`http` and `http-stream`) and over the `tcp` binding
// (TLS, a Unix socket or plain TCP, sealed when it must be), on Node's own
// modules alone. Read it top to bottom: configuration, signing, the store,
// attempts, streams, the request routes, the tcp binding, then the server.
//
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret node executor.mjs
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret EXECUTOR_BINDING=tcp node executor.mjs
//
// Its handlers are at the bottom of the configuration section: replace them
// with your own.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import process from "node:process";
import { createServer as createTlsServer } from "node:tls";

// ── Configuration ───────────────────────────────────────────────────────

/** One whole-number environment variable, or its default. */
function integer(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

const SECRETS = (process.env.EXECUTOR_SECRET ?? "")
  .split(",")
  .filter((key) => key.length > 0);
if (SECRETS.length === 0 && !process.argv.includes("--self-test")) {
  throw new Error(
    "EXECUTOR_SECRET is required: the secret shared with the workers",
  );
}
if (SECRETS.some((key) => Buffer.byteLength(key) < 32)) {
  throw new Error("EXECUTOR_SECRET: each key must be at least 32 bytes");
}
const CONFIG = {
  name: process.env.EXECUTOR_NAME ?? "node",
  host: process.env.EXECUTOR_HOST ?? "127.0.0.1",
  port: integer("EXECUTOR_PORT", 0, 0, 65_535),
  path: (process.env.EXECUTOR_PATH ?? "/bun-jobs").replace(/\/+$/, ""),
  heartbeatMs: integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000),
  maxConcurrency: integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000),
  maxBatch: integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000),
  maxDurationMs: integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000),
  maxBodyBytes: integer(
    "EXECUTOR_MAX_BODY_BYTES",
    1_048_576,
    1_024,
    1_073_741_824,
  ),
  drainGraceMs: integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000),
};

/** The protocol versions spoken. */
const PROTOCOLS = [1];
/** What the handshake says this is. */
const SDK = "bunnery-reference-node/1";
/** How long a remembered attempt and a fence are kept, in ms. */
const IDEMPOTENCY_TTL_MS = 600_000;
/** A refused job's suggested wait when the executor is busy, in ms. */
const RETRY_AFTER_MS = 1_000;
/** A stream's heartbeat never comes further apart than this, in ms. */
const STREAM_HEARTBEAT_CAP_MS = 8_000;
/** How long an attempt is held as running past its budget, in ms. */
const RUNNING_GRACE_MS = 30_000;
/** How long a finished stream's frames are kept for a re-attach, in ms. */
const STREAM_LINGER_MS = 60_000;
/** The most frame bytes a stream keeps for a re-attach. */
const STREAM_RETAINED_BYTES = 1_048_576;
/** The signature's replay window, either way, in ms. */
const WINDOW_MS = 300_000;
/** An id the answer may echo, and the pattern a bodyless request's id has. */
const ID_PATTERN = /^[\w.:~-]{1,200}$/;
/** The canary's job name. */
const CANARY = "bun-jobs:canary";

/** An error a handler throws to fail its job for good, never retried. */
class UnrecoverableJobError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnrecoverableJobError";
  }
}

/** Waits `ms`, or rejects with the signal's reason once it aborts. */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", stop, { once: true });
    function done() {
      signal.removeEventListener("abort", stop);
      resolve();
    }
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
  });
}

/**
 * The handlers, by job name. Each gets the job (`id`, `name`, `data`,
 * `attempt`, `log(line)`, `progress(value)`) and the attempt's `signal`,
 * which aborts on a cancel or when its time runs out; it returns the
 * result, any JSON, or throws.
 */
const HANDLERS = {
  echo: async (job) => job.data,
  progress: async (job) => {
    job.progress(50);
    job.log("half way");
    return { done: true };
  },
  fail: async (job) => {
    throw new Error(job.data?.message ?? "failed");
  },
  fatal: async () => {
    throw new UnrecoverableJobError("this job cannot succeed");
  },
  slow: async (job, signal) => {
    const ms = job.data?.ms ?? 60_000;
    const everyMs = job.data?.everyMs;
    const end = Date.now() + ms;
    let step = 0;
    while (Date.now() < end) {
      await sleep(
        Math.min(everyMs ?? ms, Math.max(0, end - Date.now())),
        signal,
      );
      if (everyMs !== undefined && Date.now() < end) {
        job.progress(++step);
      }
    }
    return { slept: ms };
  },
};

// ── Signing ─────────────────────────────────────────────────────────────

/** HMAC-SHA256 of `payload` under `key`, both bytes or strings. */
function hmac(key, payload) {
  return createHmac("sha256", key).update(payload).digest();
}

/** `t "." label "." body`: what a signature covers. */
function payloadOf(t, label, body) {
  return Buffer.concat([Buffer.from(`${t}.${label}.`), body]);
}

/** Whether a body is nothing but an id token, which a bodyless request could also sign. */
function isIdToken(body) {
  return (
    body.length > 0 &&
    body.length <= 200 &&
    ID_PATTERN.test(body.toString("latin1"))
  );
}

/**
 * Signs a body (bytes) or, with `body` `null`, a bodyless request's `id`,
 * as a `request` or a `response`, at `nowMs`. The first secret signs.
 */
function sign(body, { direction, secrets = SECRETS, nowMs = Date.now(), id }) {
  const t = String(Math.floor(nowMs / 1000));
  const signed = body === null ? Buffer.from(id) : body;
  const mac = hmac(
    secrets[0],
    payloadOf(t, direction === "request" ? "q" : "r", signed),
  );
  return `t=${t},v1=${mac.toString("hex")}`;
}

/** Reads a signature header: `{ t, macs }`, or `undefined` when it does not parse. */
function parseSignature(header) {
  if (typeof header !== "string" || header.length > 1024) {
    return undefined;
  }
  let t;
  const macs = [];
  for (const element of header.split(",")) {
    const equals = element.indexOf("=");
    if (equals < 0) {
      return undefined;
    }
    const name = element.slice(0, equals).trim();
    const value = element.slice(equals + 1).trim();
    if (name === "t") {
      if (t !== undefined || !/^\d{1,12}$/.test(value)) {
        return undefined;
      }
      t = value;
    } else if (name === "v1") {
      if (!/^[\da-f]{64}$/i.test(value) || macs.length === 8) {
        return undefined;
      }
      macs.push(Buffer.from(value, "hex"));
    } else if (!/^[a-z][a-z0-9]*$/.test(name)) {
      return undefined;
    }
    // Another scheme's element (`v2=`) is skipped.
  }
  return t === undefined || macs.length === 0 ? undefined : { t, macs };
}

/** Replay protection: each accepted signature's MAC, held until its `t` leaves the window. */
const seen = new Map();

/**
 * Verifies a signature over a body (bytes) or, with `body` `null`, a
 * bodyless request's `id`. Answers `{ ok: true }` or `{ ok: false, code,
 * detail }`. With `remember`, an accepted signature is remembered and its
 * second use refused as `REPLAYED`.
 */
function verify(
  body,
  header,
  { direction, secrets = SECRETS, nowMs = Date.now(), id, remember },
) {
  const parsed = parseSignature(header);
  if (parsed === undefined) {
    return {
      ok: false,
      code: "SIGNATURE_MISSING",
      detail: "No bun-jobs-signature header, or one that does not parse",
    };
  }
  let signed;
  if (body === null) {
    if (typeof id !== "string" || !ID_PATTERN.test(id)) {
      return {
        ok: false,
        code: "SIGNATURE_MISSING",
        detail:
          "A bodyless request is signed over its bun-jobs-id, and it has none",
      };
    }
    signed = Buffer.from(id);
  } else {
    signed = body;
    if (isIdToken(signed)) {
      return {
        ok: false,
        code: "SIGNATURE_INVALID",
        detail: "A body that is a bare id token is refused",
      };
    }
  }
  const payload = payloadOf(
    parsed.t,
    direction === "request" ? "q" : "r",
    signed,
  );
  let matched = false;
  let nonce = "";
  for (const [index, key] of secrets.entries()) {
    const expected = hmac(key, payload);
    if (index === 0) {
      nonce = expected.toString("hex");
    }
    for (const sent of parsed.macs) {
      if (timingSafeEqual(expected, sent)) {
        matched = true;
      }
    }
    if (matched) {
      break;
    }
  }
  if (!matched) {
    return {
      ok: false,
      code: "SIGNATURE_INVALID",
      detail: "The signature matches no configured key",
    };
  }
  const skewMs = nowMs - Number(parsed.t) * 1000;
  if (Math.abs(skewMs) > WINDOW_MS) {
    return {
      ok: false,
      code: "SIGNATURE_TIMESTAMP",
      detail: `The signature is ${Math.round(skewMs / 1000)} s from this clock`,
      skewMs,
    };
  }
  if (remember) {
    for (const [key, until] of seen) {
      if (until <= nowMs) {
        seen.delete(key);
      }
    }
    if (seen.has(nonce)) {
      return {
        ok: false,
        code: "REPLAYED",
        detail: "This signature was already used",
      };
    }
    seen.set(nonce, Number(parsed.t) * 1000 + WINDOW_MS + 1);
  }
  return { ok: true };
}

/** base64url without padding. */
function base64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

/** One `http-stream` frame line: `BJ1 seq ack mac json`, MAC'd under `sid`, as the executor (`e`). */
function frame(sid, seq, message, secret = SECRETS[0], dir = "e", ack = 0) {
  const json = typeof message === "string" ? message : JSON.stringify(message);
  const mac = hmac(secret, `BJ1\n${sid}\n${dir}\n${seq}\n${ack}\n${json}`);
  return `BJ1 ${seq} ${ack} ${base64url(mac)} ${json}`;
}

// ── The store: fences, remembered attempts, and the status aliases ──────

/** Records by key, each `{ value, expiresAt }`. */
const store = new Map();

function storeGet(key, now = Date.now()) {
  const entry = store.get(key);
  if (entry === undefined || entry.expiresAt <= now) {
    store.delete(key);
    return undefined;
  }
  return entry.value;
}

function storeSet(key, value, expiresAt) {
  store.set(key, { value, expiresAt });
}

/** Drops the expired records now and then, so the map does not grow for good. */
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (entry.expiresAt <= now) {
      store.delete(key);
    }
  }
}, 60_000).unref();

/** The instant in a fence, `<token>:<claimedAt>`. */
function fenceAt(fence) {
  return Number(fence.slice(fence.lastIndexOf(":") + 1));
}

/** Orders two fences: negative when `a` is the older claim, `undefined` when they cannot be ordered. */
function compareFences(a, b) {
  if (a === b) {
    return 0;
  }
  const left = fenceAt(a);
  const right = fenceAt(b);
  return left === right ? undefined : left - right;
}

// ── Attempts ────────────────────────────────────────────────────────────

let inFlight = 0;
let draining = false;
/** The running attempts' controllers, by attempt id. */
const controllers = new Map();
/** Attempts in progress, by idempotency key: a redelivery joins one. */
const inProgress = new Map();
/** Who hears an attempt's progress and logs as they happen, by attempt id. */
const watchers = new Map();

/** An attempt's identity across queues. */
function attemptId(ns, queue, job, attempt) {
  return JSON.stringify([ns, queue, job, attempt]);
}

function capacity() {
  return {
    inFlight,
    max: CONFIG.maxConcurrency,
    accepting: !draining && inFlight < CONFIG.maxConcurrency,
  };
}

function rejected(job, code, retryAfterMs) {
  return {
    op: "rejected",
    job: job.id,
    attempt: job.attempt,
    fence: job.fence,
    code,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
}

/** An error as the protocol carries it. */
function serializeError(error) {
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error) };
  }
  return {
    name: error.name,
    message: error.message,
    ...(error.stack ? { stack: error.stack } : {}),
  };
}

/** The attempt's time: the least of the executor's limit, the job's timeout, and the gateway's deadline less its own now. */
function budgetOf(envelope, job) {
  let budget = CONFIG.maxDurationMs;
  if (
    job.timeoutMs !== undefined &&
    job.timeoutMs > 0 &&
    job.timeoutMs < budget
  ) {
    budget = job.timeoutMs;
  }
  return Math.max(0, Math.min(budget, envelope.deadlineAt - envelope.now));
}

/** A timeout's error. */
function timeoutError(ms) {
  const error = new Error(`Timed out after ${ms}ms`);
  error.name = "JobTimeoutError";
  return error;
}

/**
 * Runs one attempt in a slot already taken; `release` frees it once the
 * handler itself returns. Settles with the outcome at the first of: the
 * handler's return or throw, its time running out, or a cancel.
 */
function execute(envelope, job, handler, release) {
  const id = attemptId(envelope.namespace, envelope.queue, job.id, job.attempt);
  const controller = new AbortController();
  controllers.set(id, controller);
  const heard = watchers.get(id) ?? new Set();
  watchers.set(id, heard);
  for (const watch of heard) {
    watch.started(false);
  }
  const started = Date.now();
  const logs = [];
  let progress;
  let over = false;
  process.stdout.write(
    `${JSON.stringify({ ran: job.name, job: job.id, attempt: job.attempt, at: started })}\n`,
  );
  const api = {
    id: job.id,
    name: job.name,
    data: job.data,
    attempt: job.attempt,
    log(line) {
      if (!over) {
        const entry = { at: Date.now(), line: String(line) };
        logs.push(entry);
        for (const watch of heard) {
          watch.event({ kind: "log", ...entry });
        }
      }
    },
    progress(value) {
      if (!over) {
        progress = value;
        for (const watch of heard) {
          watch.event({ kind: "progress", value });
        }
      }
    },
  };
  const base = () => ({
    job: job.id,
    attempt: job.attempt,
    fence: job.fence,
    durationMs: Date.now() - started,
    ...(progress === undefined ? {} : { progress }),
    ...(logs.length === 0 ? {} : { logs: [...logs] }),
  });
  const failure = (error) => ({
    op: "fail",
    ...base(),
    status: error?.name === "UnrecoverableJobError" ? "failed-fatal" : "failed",
    error: serializeError(error),
  });
  const ms = budgetOf(envelope, job);
  if (ms <= 0) {
    controller.abort(timeoutError(0));
  }
  const handled = (async () => {
    if (controller.signal.aborted) {
      throw controller.signal.reason;
    }
    const result = await handler(api, controller.signal);
    return result === undefined
      ? { op: "result", ...base(), status: "completed" }
      : {
          op: "result",
          ...base(),
          status: "completed",
          result: JSON.parse(JSON.stringify(result)),
        };
  })().catch(failure);
  let timer;
  const stopped = new Promise((resolve) => {
    const onAbort = () => resolve(failure(controller.signal.reason));
    if (controller.signal.aborted) {
      onAbort();
      return;
    }
    controller.signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => controller.abort(timeoutError(ms)), ms);
  });
  void handled.then(() => {
    release();
    if (controllers.get(id) === controller) {
      controllers.delete(id);
    }
  });
  return Promise.race([handled, stopped]).then((outcome) => {
    over = true;
    clearTimeout(timer);
    if (watchers.get(id) === heard) {
      watchers.delete(id);
    }
    return outcome;
  });
}

/** The canary: `steps` progress values `stepMs` apart, one log line, and its nonce back. */
async function canary(job, signal) {
  const data = job.data ?? {};
  const bounded = (value, fallback, max) =>
    value === undefined
      ? fallback
      : Number.isSafeInteger(value) && value >= 0 && value <= max
        ? value
        : undefined;
  const steps = bounded(data.steps, 3, 10);
  const stepMs = bounded(data.stepMs, 100, 1_000);
  if (
    typeof data.nonce !== "string" ||
    data.nonce.length > 128 ||
    steps === undefined ||
    stepMs === undefined
  ) {
    throw new UnrecoverableJobError(
      "A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }",
    );
  }
  for (let step = 1; step <= steps; step++) {
    await sleep(stepMs, signal).catch(() => {});
    job.progress(Math.round((step / steps) * 100));
  }
  job.log(`canary ${data.nonce}`);
  return { nonce: data.nonce, checks: [] };
}

/**
 * One job of an invoke: refused, joined, answered from memory, or run.
 * `watch` hears it start and its events, for a stream.
 */
async function runJob(envelope, job, watch) {
  const isCanary = job.name === CANARY;
  const handler =
    envelope.kind === "run"
      ? undefined
      : isCanary
        ? canary
        : HANDLERS[job.name];
  if (handler === undefined) {
    return {
      op: "fail",
      job: job.id,
      attempt: job.attempt,
      fence: job.fence,
      status: "handler-not-found",
      error: {
        name: "HandlerNotFoundError",
        message:
          envelope.kind === "run"
            ? `No run handler for runner "${job.name}" on this executor`
            : `No handler for "${job.name}" on this executor`,
      },
    };
  }
  const id = attemptId(envelope.namespace, envelope.queue, job.id, job.attempt);
  // A redelivery of an attempt in progress here joins it, holding no slot.
  const joined = isCanary ? undefined : inProgress.get(job.idempotencyKey);
  if (joined !== undefined) {
    const heard = watch === undefined ? undefined : watchers.get(id);
    heard?.add(watch);
    watch?.started(true);
    try {
      return { ...(await joined), job: job.id, attempt: job.attempt };
    } finally {
      heard?.delete(watch);
    }
  }
  if (draining) {
    return rejected(job, "DRAINING", 0);
  }
  if (inFlight >= CONFIG.maxConcurrency) {
    return rejected(job, "BUSY", RETRY_AFTER_MS);
  }
  inFlight++;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      inFlight--;
      onRelease();
    }
  };
  const subscribe = () => {
    if (watch !== undefined) {
      const heard = watchers.get(id) ?? new Set();
      heard.add(watch);
      watchers.set(id, heard);
    }
  };
  // The canary writes nothing durable, so it is neither fenced nor remembered.
  if (isCanary) {
    subscribe();
    return await execute(envelope, job, handler, release);
  }
  const pending = (async () => {
    const now = Date.now();
    const fenceKey = `f:${JSON.stringify([envelope.namespace, envelope.queue, job.id])}`;
    const attemptKey = `a:${job.idempotencyKey}`;
    const aliasKey = `s:${id}`;
    // Fencing: refuse a claim older than one already seen for this job.
    const stored = storeGet(fenceKey, now);
    const order =
      stored === undefined ? undefined : compareFences(job.fence, stored);
    if (order !== undefined && order < 0) {
      release();
      return rejected(job, "STALE_FENCE");
    }
    // Two claims at one instant cannot be ordered: let through, never stored.
    if (stored === undefined || order !== undefined) {
      storeSet(fenceKey, job.fence, now + IDEMPOTENCY_TTL_MS);
    }
    const before = storeGet(attemptKey, now);
    if (before?.kind === "done") {
      release();
      return { ...before.outcome, job: job.id, attempt: job.attempt };
    }
    const runningUntil = now + budgetOf(envelope, job) + RUNNING_GRACE_MS;
    storeSet(attemptKey, { kind: "running" }, runningUntil);
    storeSet(
      aliasKey,
      job.idempotencyKey,
      Math.max(runningUntil, now + IDEMPOTENCY_TTL_MS),
    );
    subscribe();
    const outcome = await execute(envelope, job, handler, release);
    const at = Date.now();
    const { job: _job, attempt: _attempt, ...retained } = outcome;
    storeSet(
      attemptKey,
      { kind: "done", outcome: retained },
      at + IDEMPOTENCY_TTL_MS,
    );
    storeSet(aliasKey, job.idempotencyKey, at + IDEMPOTENCY_TTL_MS);
    return outcome;
  })();
  inProgress.set(job.idempotencyKey, pending);
  try {
    return await pending;
  } finally {
    if (inProgress.get(job.idempotencyKey) === pending) {
      inProgress.delete(job.idempotencyKey);
    }
  }
}

/** What the executor knows of one attempt. */
function statusOf(ref) {
  const out = {
    queue: { ns: ref.queue.ns, queue: ref.queue.queue },
    job: ref.job,
    attempt: ref.attempt,
  };
  const id = attemptId(ref.queue.ns, ref.queue.queue, ref.job, ref.attempt);
  const key = storeGet(`s:${id}`);
  const record = key === undefined ? undefined : storeGet(`a:${key}`);
  if (record?.kind === "done") {
    return { ...out, state: "done", outcome: record.outcome };
  }
  if (record?.kind === "running" || controllers.has(id)) {
    return { ...out, state: "running" };
  }
  return { ...out, state: "unknown" };
}

/** Aborts the named attempts running here. */
function cancelJobs(refs, reason) {
  return refs.map((ref) => {
    const controller = controllers.get(
      attemptId(ref.queue.ns, ref.queue.queue, ref.job, ref.attempt),
    );
    const cancelled = controller !== undefined && !controller.signal.aborted;
    if (cancelled) {
      const error = new Error(
        `Cancelled by the gateway${reason ? ` (${reason})` : ""}`,
      );
      error.name = "AbortError";
      controller.abort(error);
    }
    return {
      queue: { ns: ref.queue.ns, queue: ref.queue.queue },
      job: ref.job,
      attempt: ref.attempt,
      cancelled,
    };
  });
}

// ── Streams ─────────────────────────────────────────────────────────────

/** Streams kept for a re-attach, by invoke id. */
const streams = new Map();

/** One streamed invoke's frames, with the readers that hear them. */
class StreamLog {
  constructor(sid) {
    this.sid = sid;
    this.seq = 0;
    this.frames = [];
    this.bytes = 0;
    this.dropped = 0;
    this.readers = new Set();
    this.endedAt = undefined;
  }

  write(message) {
    if (this.endedAt !== undefined) {
      return;
    }
    const seq = ++this.seq;
    const line = frame(this.sid, seq, message);
    this.frames.push({ seq, op: message.op, line });
    this.bytes += line.length;
    while (this.bytes > STREAM_RETAINED_BYTES && this.frames.length > 1) {
      const gone = this.frames.shift();
      this.bytes -= gone.line.length;
      this.dropped = gone.seq;
    }
    for (const reader of this.readers) {
      reader.res.write(chunk(reader.format, seq, message.op, line));
    }
  }

  end() {
    this.endedAt = Date.now();
    for (const reader of this.readers) {
      reader.res.end();
    }
    this.readers.clear();
  }

  /** Sends the frames after `after` to `res`, then the live ones; `false` when it cannot. `id` is echoed. */
  open(res, format, after, id) {
    if (after > this.seq || after < this.dropped) {
      return false;
    }
    res.writeHead(200, streamHeaders(format, id));
    if (format === "sse") {
      res.write(": open\n\n");
    }
    for (const entry of this.frames) {
      if (entry.seq > after) {
        res.write(chunk(format, entry.seq, entry.op, entry.line));
      }
    }
    if (this.endedAt !== undefined) {
      res.end();
      return true;
    }
    const reader = { res, format };
    this.readers.add(reader);
    res.on("close", () => this.readers.delete(reader));
    return true;
  }
}

/** One frame as the format writes it. */
function chunk(format, seq, op, line) {
  return format === "sse"
    ? `id: ${seq}\nevent: ${op}\ndata: ${line}\n\n`
    : `${line}\n`;
}

/** A stream's headers. */
function streamHeaders(format, id) {
  return {
    "content-type":
      format === "sse"
        ? "text/event-stream; charset=utf-8"
        : "application/x-ndjson; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
    "bun-jobs-protocol": "1",
    ...(id ? { "bun-jobs-id": id } : {}),
  };
}

/** The stream format an `accept` header asks for: `sse`, `ndjson`, or `null` for a plain answer. */
function negotiateStream(accept) {
  if (!accept) {
    return null;
  }
  const weights = {
    "text/event-stream": 0,
    "application/x-ndjson": 0,
    "application/json": 0,
  };
  for (const range of accept.split(",")) {
    const [type, ...params] = range.split(";").map((part) => part.trim());
    let q = 1;
    for (const param of params) {
      const [name, value] = param.split("=").map((part) => part.trim());
      if (name.toLowerCase() === "q") {
        q = Number(value);
        if (!Number.isFinite(q) || q < 0 || q > 1) {
          q = 0;
        }
      }
    }
    const key = type.toLowerCase();
    if (key in weights) {
      weights[key] = Math.max(weights[key], q);
    }
  }
  const sse = weights["text/event-stream"];
  const ndjson = weights["application/x-ndjson"];
  const json = weights["application/json"];
  if (sse > 0 && sse >= ndjson && sse > json) {
    return "sse";
  }
  return ndjson > 0 && ndjson > json ? "ndjson" : null;
}

/** Drops the finished streams kept past their time. */
function sweepStreams(now = Date.now()) {
  for (const [sid, log] of streams) {
    if (log.endedAt !== undefined && now - log.endedAt > STREAM_LINGER_MS) {
      streams.delete(sid);
    }
  }
}

/** Answers an invoke as a stream of frames, kept for a re-attach. */
function streamInvoke(res, envelope, format, id) {
  sweepStreams();
  const log = new StreamLog(envelope.id);
  streams.set(envelope.id, log);
  log.open(res, format, 0, id);
  const running = new Map();
  const beat = setInterval(
    () =>
      log.write({
        op: "heartbeat",
        running: [...running.values()],
        capacity: capacity(),
        at: Date.now(),
      }),
    Math.min(CONFIG.heartbeatMs, STREAM_HEARTBEAT_CAP_MS),
  );
  const one = async (job, index) => {
    let pseq = 0;
    let streamed = false;
    const watch = {
      started: (duplicate) => {
        streamed = true;
        running.set(job.id, {
          job: job.id,
          attempt: job.attempt,
          since: Date.now(),
        });
        log.write({
          op: "accepted",
          job: job.id,
          attempt: job.attempt,
          fence: job.fence,
          ...(duplicate ? { duplicate: true } : {}),
          at: Date.now(),
        });
      },
      event: (event) =>
        log.write(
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
        ),
    };
    const outcome =
      index < CONFIG.maxBatch
        ? await runJob(envelope, job, watch)
        : rejected(job, "BUSY", 0);
    running.delete(job.id);
    // Lines already sent as frames are not sent twice.
    const { logs, ...rest } = outcome;
    log.write({
      ...(streamed || logs === undefined ? rest : outcome),
      at: Date.now(),
    });
  };
  void Promise.all(envelope.jobs.map(one))
    .then(
      () => log.write({ op: "close", code: "COMPLETE", at: Date.now() }),
      (error) => {
        process.stderr.write(`stream failed: ${error?.stack ?? error}\n`);
        log.write({ op: "close", code: "INTERNAL", at: Date.now() });
      },
    )
    .finally(() => {
      clearInterval(beat);
      log.end();
    });
}

// ── Validation ──────────────────────────────────────────────────────────

/** Checks a message against its op's schema; answers the issues, empty when it fits. */
function validate(message) {
  const issues = [];
  const fail = (path, text) =>
    issues.push({ target: "body", path, message: text });
  const isObject = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const integerAt = (value, min) => Number.isSafeInteger(value) && value >= min;
  const ident = (value, path, max = Infinity) => {
    if (typeof value !== "string" || value.length === 0 || value.length > max) {
      fail(path, "Expected a non-empty string");
    }
  };
  const optional = (object, key, check) => {
    if (object[key] !== undefined) {
      check(object[key], key);
    }
  };
  const number = (value, path, min) => {
    if (!integerAt(value, min)) {
      fail(path, `Expected a whole number of at least ${min}`);
    }
  };
  const jobRefs = (list, path) => {
    if (!Array.isArray(list) || list.length === 0) {
      fail(path, "Expected a non-empty array");
      return;
    }
    list.forEach((ref, index) => {
      const at = `${path}.${index}`;
      if (!isObject(ref) || !isObject(ref.queue)) {
        fail(at, "Expected { queue: { ns, queue }, job, attempt }");
        return;
      }
      ident(ref.queue.ns, `${at}.queue.ns`);
      ident(ref.queue.queue, `${at}.queue.queue`);
      ident(ref.job, `${at}.job`, 191);
      number(ref.attempt, `${at}.attempt`, 1);
    });
  };
  if (message.v !== 1) {
    fail("v", "Expected 1");
  }
  ident(message.id, "id");
  optional(message, "at", (value) => number(value, "at", 0));
  switch (message.op) {
    case "invoke": {
      number(message.now, "now", 0);
      number(message.deadlineAt, "deadlineAt", 0);
      ident(message.namespace, "namespace");
      ident(message.queue, "queue");
      if (!isObject(message.worker)) {
        fail("worker", "Expected { id, key }");
      } else {
        ident(message.worker.id, "worker.id");
        ident(message.worker.key, "worker.key");
      }
      optional(message, "kind", (value) => {
        if (value !== "job" && value !== "run") {
          fail("kind", 'Expected "job" or "run"');
        }
      });
      if (!Array.isArray(message.jobs) || message.jobs.length === 0) {
        fail("jobs", "Expected a non-empty array");
        break;
      }
      message.jobs.forEach((job, index) => {
        const at = `jobs.${index}`;
        if (!isObject(job)) {
          fail(at, "Expected an object");
          return;
        }
        ident(job.id, `${at}.id`, 191);
        ident(job.name, `${at}.name`);
        number(job.attempt, `${at}.attempt`, 1);
        number(job.delivery, `${at}.delivery`, 1);
        ident(job.idempotencyKey, `${at}.idempotencyKey`);
        if (
          typeof job.fence !== "string" ||
          job.fence.length > 256 ||
          !/^\S+:\d{1,16}$/.test(job.fence)
        ) {
          fail(`${at}.fence`, "Expected <token>:<claimedAt>");
        }
        optional(job, "maxAttempts", (value) =>
          number(value, `${at}.maxAttempts`, 1),
        );
        optional(job, "createdAt", (value) =>
          number(value, `${at}.createdAt`, 0),
        );
        optional(job, "timeoutMs", (value) =>
          number(value, `${at}.timeoutMs`, 0),
        );
        optional(job, "priority", (value) => {
          if (!Number.isSafeInteger(value)) {
            fail(`${at}.priority`, "Expected a whole number");
          }
        });
        optional(job, "repeatKey", (value) => {
          if (value !== null && typeof value !== "string") {
            fail(`${at}.repeatKey`, "Expected a string or null");
          }
        });
        optional(job, "parent", (value) => {
          if (
            value !== null &&
            !(
              isObject(value) &&
              typeof value.queue === "string" &&
              typeof value.id === "string"
            )
          ) {
            fail(`${at}.parent`, "Expected { queue, id } or null");
          }
        });
      });
      break;
    }
    case "cancel":
      jobRefs(message.jobs, "jobs");
      optional(message, "reason", (value) => {
        if (!["timeout", "lock-lost", "closing", "cancelled"].includes(value)) {
          fail("reason", "Expected timeout, lock-lost, closing or cancelled");
        }
      });
      break;
    case "status":
      jobRefs(message.jobs, "jobs");
      break;
    default:
      break;
  }
  return issues;
}

// ── Answers ─────────────────────────────────────────────────────────────

const TITLES = {
  UNSUPPORTED_OP: "Unsupported operation",
  UNSUPPORTED_PROTOCOL: "Unsupported protocol version",
  SIGNATURE_MISSING: "Signature missing or malformed",
  SIGNATURE_INVALID: "Signature invalid",
  SIGNATURE_TIMESTAMP: "Signature outside the replay window",
  REPLAYED: "Request replayed",
  TOO_LARGE: "Message too large",
  VALIDATION: "Message validation failed",
  ATTEMPT_UNKNOWN: "Attempt unknown",
  INTERNAL: "Internal executor error",
};

/**
 * Sends JSON. `signed` is the request's echoable id (or `""`) once it is
 * authenticated, and `null` before: only an authenticated request gets a
 * signature, so nobody unauthenticated obtains one over bytes they chose.
 */
function send(
  res,
  status,
  body,
  signed,
  contentType = "application/json",
  extra = {},
) {
  const text = Buffer.from(JSON.stringify(body));
  const headers = {
    "content-type": contentType,
    "cache-control": "no-store",
    "bun-jobs-protocol": "1",
    "content-length": String(text.length),
    ...extra,
  };
  if (signed !== null) {
    headers["bun-jobs-signature"] = sign(text, { direction: "response" });
    if (signed !== "") {
      headers["bun-jobs-id"] = signed;
    }
  }
  res.writeHead(status, headers);
  res.end(text);
}

/** Sends an RFC 9457 problem. */
function problem(res, status, code, extras, signed, headers) {
  send(
    res,
    status,
    {
      type: `urn:bun-jobs:error:${code}`,
      title: TITLES[code] ?? code,
      status,
      code,
      ...extras,
    },
    signed,
    "application/problem+json",
    headers,
  );
}

/** An id worth echoing, or `""`. */
function echoable(id) {
  return typeof id === "string" && ID_PATTERN.test(id) ? id : "";
}

// ── Routes ──────────────────────────────────────────────────────────────

/** The handshake: public, or the full document for a signed request. */
function handshake(req, res) {
  const header = req.headers["bun-jobs-signature"];
  const id = req.headers["bun-jobs-id"];
  let authenticated = null;
  if (header !== undefined) {
    authenticated = verify(null, header, {
      direction: "request",
      id,
      remember: true,
    }).ok;
  }
  const document = {
    v: 1,
    op: "handshake",
    protocols: PROTOCOLS,
    authenticated,
    maxBatch: CONFIG.maxBatch,
    maxDurationMs: CONFIG.maxDurationMs,
    now: Date.now(),
  };
  if (authenticated !== true) {
    send(res, 200, document, null);
    return;
  }
  send(
    res,
    200,
    {
      ...document,
      name: CONFIG.name,
      runtime: `node/${process.versions.node}`,
      sdk: SDK,
      names: Object.keys(HANDLERS),
      maxBodyBytes: CONFIG.maxBodyBytes,
      features: {
        cancel: "v1",
        health: "v1",
        canary: "v1",
        "replay-protection": "v1",
        "progress-stream": "v1",
        "stream-resume": "v1",
        idempotency: "v1",
        fencing: "v1",
        "attempt-status": "v1",
      },
      secretHash: createHash("sha256").update(SECRETS[0]).digest("hex"),
    },
    echoable(id),
  );
}

/** A re-attach: the frames of a stream after `last-event-id`. */
function reattach(req, res, sid) {
  const id = req.headers["bun-jobs-id"];
  const after = String(req.headers["last-event-id"] ?? "").trim();
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    problem(
      res,
      401,
      "SIGNATURE_MISSING",
      { detail: "A re-attach needs a bun-jobs-id" },
      null,
    );
    return;
  }
  const base = Buffer.from(
    `BJ1-REATTACH\n${sid}\n${after === "" ? "0" : after}\n${id}`,
  );
  const verified = verify(base, req.headers["bun-jobs-signature"], {
    direction: "request",
    remember: true,
  });
  if (!verified.ok) {
    problem(res, 401, verified.code, { detail: verified.detail }, null);
    return;
  }
  sweepStreams();
  const log = streams.get(sid);
  const format = negotiateStream(req.headers.accept) ?? "sse";
  if (
    log === undefined ||
    !/^(?:0|[1-9]\d{0,15})$/.test(after || "0") ||
    !log.open(res, format, Number(after || "0"), id)
  ) {
    problem(
      res,
      404,
      "ATTEMPT_UNKNOWN",
      { detail: "This executor does not hold that stream from there" },
      id,
    );
  }
}

/** Reads a request's body, at most `max` bytes: the bytes, or `null` past the limit. */
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > max) {
      resolve(null);
      return;
    }
    const chunks = [];
    let size = 0;
    let over = false;
    req.on("data", (part) => {
      size += part.length;
      if (size > max) {
        over = true;
      } else if (!over) {
        chunks.push(part);
      }
    });
    req.on("end", () => resolve(over ? null : Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** A `POST`: the protocol header, the size, the signature, JSON, the version, the schema, then the op. */
async function post(req, res) {
  const version = req.headers["bun-jobs-protocol"];
  const unsupported = {
    detail: "This executor speaks protocol 1",
    supported: PROTOCOLS,
  };
  if (
    version !== undefined &&
    !PROTOCOLS.map(String).includes(version.trim())
  ) {
    problem(res, 400, "UNSUPPORTED_PROTOCOL", unsupported, null);
    return;
  }
  const raw = await readBody(req, CONFIG.maxBodyBytes);
  if (raw === null) {
    problem(
      res,
      413,
      "TOO_LARGE",
      { detail: `The body is larger than ${CONFIG.maxBodyBytes} bytes` },
      null,
      { connection: "close" },
    );
    return;
  }
  const verified = verify(raw, req.headers["bun-jobs-signature"], {
    direction: "request",
    remember: true,
  });
  if (!verified.ok) {
    problem(
      res,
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
    return;
  }
  const signed = echoable(req.headers["bun-jobs-id"]);
  let message;
  try {
    message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    problem(
      res,
      400,
      "VALIDATION",
      {
        detail: "The body is not UTF-8 JSON",
        issues: [{ target: "body", path: "", message: "Not valid JSON" }],
      },
      signed,
    );
    return;
  }
  if (typeof message?.v === "number" && !PROTOCOLS.includes(message.v)) {
    problem(res, 400, "UNSUPPORTED_PROTOCOL", unsupported, signed);
    return;
  }
  if (
    message === null ||
    typeof message !== "object" ||
    Array.isArray(message)
  ) {
    problem(
      res,
      400,
      "VALIDATION",
      {
        detail: "The message is not an object",
        issues: [{ target: "body", path: "", message: "Expected an object" }],
      },
      signed,
    );
    return;
  }
  if (!["invoke", "cancel", "ping", "health", "status"].includes(message.op)) {
    const op =
      typeof message.op === "string"
        ? `"${message.op}"`
        : "a message without an op";
    problem(
      res,
      400,
      "UNSUPPORTED_OP",
      { detail: `This executor does not accept ${op}` },
      signed,
    );
    return;
  }
  const issues = validate(message);
  if (issues.length > 0) {
    problem(
      res,
      400,
      "VALIDATION",
      { detail: "The message does not match its op's schema", issues },
      signed,
    );
    return;
  }
  const reply = echoable(message.id) || signed;
  await dispatch(req, res, message, reply);
}

/** Answers an authenticated, valid message. */
async function dispatch(req, res, message, reply) {
  switch (message.op) {
    case "invoke": {
      const seen = new Set();
      const issues = [];
      message.jobs.forEach((job, index) => {
        if (seen.has(job.id)) {
          issues.push({
            target: "body",
            path: `jobs.${index}.id`,
            message: "A job id may appear once per invoke",
          });
        }
        seen.add(job.id);
      });
      if (issues.length > 0) {
        problem(res, 400, "VALIDATION", { issues }, reply);
        return;
      }
      const format = negotiateStream(req.headers.accept);
      if (format !== null) {
        streamInvoke(res, message, format, reply);
        return;
      }
      const outcomes = await Promise.all(
        message.jobs.map((job, index) =>
          index < CONFIG.maxBatch
            ? runJob(message, job)
            : rejected(job, "BUSY", 0),
        ),
      );
      send(
        res,
        200,
        {
          v: 1,
          op: "invoke-result",
          id: message.id,
          now: Date.now(),
          outcomes,
          capacity: capacity(),
        },
        reply,
      );
      return;
    }
    case "cancel":
      send(
        res,
        200,
        {
          v: 1,
          op: "cancel-result",
          id: message.id,
          jobs: cancelJobs(message.jobs, message.reason),
          at: Date.now(),
        },
        reply,
      );
      return;
    case "ping":
      send(
        res,
        200,
        {
          v: 1,
          op: "pong",
          id: message.id,
          capacity: capacity(),
          at: Date.now(),
        },
        reply,
      );
      return;
    case "health": {
      const current = capacity();
      send(
        res,
        200,
        {
          v: 1,
          op: "health-result",
          id: message.id,
          ok: current.accepting,
          capacity: current,
          checks: [],
          at: Date.now(),
        },
        reply,
      );
      return;
    }
    case "status":
      send(
        res,
        200,
        {
          v: 1,
          op: "status-result",
          id: message.id,
          jobs: message.jobs.map(statusOf),
          at: Date.now(),
        },
        reply,
      );
  }
}

/** `/readyz`: taking work, and not draining. */
function readyz(res) {
  if (draining) {
    send(res, 503, { ready: false, reason: "draining" }, null);
  } else if (inFlight >= CONFIG.maxConcurrency) {
    send(res, 503, { ready: false, reason: "busy" }, null);
  } else {
    send(res, 200, { ready: true }, null);
  }
}

/** Probes answer at the server's root as well as under the mount. */
const ROOT_PROBES = new Set(["/healthz", "/readyz"]);

/** Routes one request. */
async function route(req, res) {
  const url = new URL(req.url ?? "/", "http://executor");
  const path = url.pathname;
  const mounted =
    CONFIG.path === "" ||
    path === CONFIG.path ||
    path.startsWith(`${CONFIG.path}/`) ||
    ROOT_PROBES.has(path);
  if (!mounted) {
    send(
      res,
      404,
      {
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: `The remote executor is mounted at ${CONFIG.path || "/"}`,
      },
      null,
      "application/problem+json",
    );
    return;
  }
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") {
    // Node leaves out the body of an answer to HEAD by itself.
    const segment = path.replace(/\/+$/, "").split("/").pop();
    const sid = url.searchParams.get("stream");
    if (sid !== null) {
      reattach(req, res, sid);
    } else if (segment === "healthz") {
      send(res, 200, { ok: true }, null);
    } else if (segment === "readyz") {
      readyz(res);
    } else {
      handshake(req, res);
    }
    return;
  }
  if (method !== "POST") {
    problem(
      res,
      405,
      "UNSUPPORTED_OP",
      { detail: "GET answers the handshake; every other operation is a POST" },
      null,
      { allow: "GET, HEAD, POST" },
    );
    return;
  }
  await post(req, res);
}

// ── The tcp binding ─────────────────────────────────────────────────────
//
// With EXECUTOR_BINDING=tcp the same handlers, store and attempts are served
// over one session per connection, in binary frames: TLS (`tcp+tls://`,
// with EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY), a Unix socket (`unix://`,
// with EXECUTOR_UNIX) or plain TCP (`tcp://`). A plain session from another
// host is sealed with AES-256-GCM; a loopback one only when the hello asks.
// A dropped session is not resumed: the worker asks `status` on its next.

/** What each side sends first on a connection. */
const PREFACE = Buffer.from("BJRP/1\r\n");
/** The ALPN protocol a TLS connection agrees on. */
const ALPN = "bun-jobs/1";
const HEADER_BYTES = 48;
const MAC_BYTES = 32;
const AEAD_TAG_BYTES = 16;
const FLAG_SEQUENCED = 0x01;
const FLAG_SEALED = 0x02;
const FLAG_HANDSHAKE = 0x04;
const FLAG_RESET = 0x08;
const KNOWN_FLAGS = 0x0f;
/** The smallest frame: a header, a byte of payload and the shorter tag. */
const MIN_FRAME_BYTES = HEADER_BYTES + 1 + AEAD_TAG_BYTES;
/** The smallest length a connection may announce, and the largest. */
const MIN_LENGTH = 64;
const MAX_FRAME_BYTES = () => CONFIG.maxBodyBytes + HEADER_BYTES + MAC_BYTES;
/** The ops sent with seq 0. */
const UNSEQUENCED_OPS = new Set(["hello", "welcome", "ack"]);
/** A frame nonce: 16 random bytes, base64url without padding. */
const NONCE_PATTERN = /^[\w-]{22}$/;
/** How long a bare `ack` waits by default, and at most. */
const ACK_DELAY_MS = 50;
const MAX_ACK_DELAY_MS = 1_000;
const TWO_32 = 2 ** 32;

/** A frame refused, with the reason: `too-large`, `malformed`, `mac` or `context`. */
class FrameRefused extends Error {
  constructor(reason, detail) {
    super(detail);
    this.reason = reason;
  }
}

/** The bytes a frame's MAC or AAD starts with. */
function binaryPrefix(sid, dir) {
  return Buffer.from(`BJ1b\n${sid}\n${dir}\n`);
}

/** A `hello` is MAC'd with `-`, a `welcome` with a nonce, nothing else with `-`. */
/**
 * Whether a frame is a refusal: a `close` at seq 0, sent in the `welcome`'s
 * place for a `hello` that verified, MAC'd with that `hello`'s nonce.
 */
function isRefusal(op, seq) {
  return op === "close" && seq === 0;
}

/** Whether a frame's op may be MAC'd with `sid`: a refusal only with a nonce. */
function fitsFrame(op, seq, sid) {
  return isRefusal(op, seq) ? NONCE_PATTERN.test(sid) : sidFits(op, sid);
}

/** Whether a frame carries HANDSHAKE: `hello`, `welcome` and a refusal. */
function isHandshake(op, seq) {
  return op === "hello" || op === "welcome" || isRefusal(op, seq);
}

/** Whether `seq` fits the op: 0 exactly for `hello`, `welcome`, `ack` and a refusal. */
function seqFits(op, seq) {
  return (seq === 0) === (UNSEQUENCED_OPS.has(op) || isRefusal(op, seq));
}

function sidFits(op, sid) {
  if (op === "hello") {
    return sid === "-";
  }
  if (op === "welcome") {
    return NONCE_PATTERN.test(sid);
  }
  return sid !== "-";
}

function writeCounter(buffer, offset, value) {
  buffer.writeUInt32BE(Math.floor(value / TWO_32), offset);
  buffer.writeUInt32BE(value % TWO_32, offset + 4);
}

/** A counter, or -1 above 2^53 - 1. */
function readCounter(buffer, offset) {
  const high = buffer.readUInt32BE(offset);
  return high > 0x1f_ffff
    ? -1
    : high * TWO_32 + buffer.readUInt32BE(offset + 4);
}

/** The AES-GCM nonce: the sender's direction constant, then its `pn`. */
function aeadNonce(dir, pn) {
  const nonce = Buffer.alloc(12);
  nonce.writeUInt32BE(dir === "g" ? 0x67 : 0x65, 0);
  writeCounter(nonce, 4, pn);
  return nonce;
}

/** A sealed session's two direction keys (HKDF-SHA256 over the two nonces). */
function sessionKeys(key, sid) {
  const [dialler, dialled, extra] = sid.split(".");
  if (
    extra !== undefined ||
    !NONCE_PATTERN.test(dialler ?? "") ||
    !NONCE_PATTERN.test(dialled ?? "")
  ) {
    throw new Error(
      "A sealed session's sid is its two 22-character nonces, joined by a dot",
    );
  }
  const salt = Buffer.concat([
    Buffer.from(dialler, "base64url"),
    Buffer.from(dialled, "base64url"),
  ]);
  const derive = (dir) =>
    Buffer.from(
      hkdfSync("sha256", Buffer.from(key), salt, `bun-jobs/1 aead ${dir}`, 32),
    );
  return { g: derive("g"), e: derive("e") };
}

/**
 * One binary frame around a message's JSON: the flags follow its op and
 * `seq`; MAC'd with `key`, or sealed with `sealKey` (the sender's direction key).
 */
function encodeBinary(json, { sid, dir, pn, seq, ack, key, sealKey }) {
  const { op } = JSON.parse(json);
  if (!seqFits(op, seq) || !fitsFrame(op, seq, sid)) {
    throw new Error(`"${op}" cannot be sent with seq ${seq} under sid ${sid}`);
  }
  const flags =
    (seq > 0 ? FLAG_SEQUENCED : 0) |
    (isHandshake(op, seq) ? FLAG_HANDSHAKE : 0) |
    (sealKey === undefined ? 0 : FLAG_SEALED);
  const header = Buffer.alloc(HEADER_BYTES);
  header[0] = 0x42;
  header[1] = 0x4a;
  header[2] = 1;
  header[3] = flags;
  writeCounter(header, 12, pn);
  writeCounter(header, 20, seq);
  writeCounter(header, 28, ack);
  header.writeUInt16BE(1, 46);
  const payload = Buffer.from(json);
  const prefix = binaryPrefix(sid, dir);
  if (sealKey !== undefined) {
    const cipher = createCipheriv("aes-256-gcm", sealKey, aeadNonce(dir, pn));
    cipher.setAAD(Buffer.concat([prefix, header]));
    const sealed = Buffer.concat([cipher.update(payload), cipher.final()]);
    return Buffer.concat([header, sealed, cipher.getAuthTag()]);
  }
  const tag = hmac(key, Buffer.concat([prefix, header, payload]));
  return Buffer.concat([header, payload, tag]);
}

/**
 * Checks a frame in the protocol's order (its size, its shape, its tag,
 * then its message) and returns `{ pn, seq, ack, message, json, key }`,
 * or throws `FrameRefused`. `openKey` is the sender's direction key on a
 * sealed session, which then refuses a frame that is not sealed.
 */
function openBinary(bytes, { sid, dir, keys, openKey, maxBytes }) {
  if (maxBytes !== undefined && bytes.length > maxBytes) {
    throw new FrameRefused("too-large", `The frame is over ${maxBytes} bytes`);
  }
  if (bytes.length < MIN_FRAME_BYTES) {
    throw new FrameRefused(
      "malformed",
      "The frame is shorter than a header and a tag",
    );
  }
  const flags = bytes[3];
  const pn = readCounter(bytes, 12);
  const seq = readCounter(bytes, 20);
  const ack = readCounter(bytes, 28);
  const fragIndex = bytes.readUInt16BE(44);
  const fragCount = bytes.readUInt16BE(46);
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4a) {
    throw new FrameRefused("malformed", 'A binary frame starts "BJ"');
  }
  if (bytes[2] !== 1) {
    throw new FrameRefused(
      "malformed",
      `A binary frame of version ${bytes[2]}, and this side reads version 1`,
    );
  }
  if ((flags & ~KNOWN_FLAGS) !== 0) {
    throw new FrameRefused(
      "malformed",
      "The frame sets a flag version 1 does not define",
    );
  }
  if (pn < 0 || seq < 0 || ack < 0) {
    throw new FrameRefused("malformed", "pn, seq and ack are at most 2^53 - 1");
  }
  if (seq > 0 !== ((flags & FLAG_SEQUENCED) !== 0)) {
    throw new FrameRefused(
      "malformed",
      "SEQUENCED is set exactly when seq is above 0",
    );
  }
  if (fragCount < 1 || fragIndex >= fragCount) {
    throw new FrameRefused(
      "malformed",
      "fragIndex is below fragCount, at least 1",
    );
  }
  const isSealed = (flags & FLAG_SEALED) !== 0;
  const tagBytes = isSealed ? AEAD_TAG_BYTES : MAC_BYTES;
  if (bytes.length < HEADER_BYTES + tagBytes + 1) {
    throw new FrameRefused("malformed", "The frame has no payload");
  }
  if (isSealed !== (openKey !== undefined)) {
    throw new FrameRefused(
      "context",
      isSealed
        ? "A sealed frame on a session that is not sealed"
        : "A frame that is not sealed on a sealed session",
    );
  }
  const header = bytes.subarray(0, HEADER_BYTES);
  const body = bytes.subarray(HEADER_BYTES, bytes.length - tagBytes);
  const tag = bytes.subarray(bytes.length - tagBytes);
  const prefix = binaryPrefix(sid, dir);
  let payload;
  let keyIndex = -1;
  if (openKey !== undefined) {
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        openKey,
        aeadNonce(dir, pn),
      );
      decipher.setAAD(Buffer.concat([prefix, header]));
      decipher.setAuthTag(tag);
      payload = Buffer.concat([decipher.update(body), decipher.final()]);
    } catch {
      throw new FrameRefused(
        "mac",
        "The frame does not open under this session's key for this sender",
      );
    }
  } else {
    const data = Buffer.concat([prefix, header, body]);
    keys.forEach((key, index) => {
      if (timingSafeEqual(hmac(key, data), tag) && keyIndex < 0) {
        keyIndex = index;
      }
    });
    if (keyIndex < 0) {
      throw new FrameRefused(
        "mac",
        "The frame's MAC matches no key for this session and sender",
      );
    }
    payload = body;
  }
  if (fragCount !== 1) {
    throw new FrameRefused(
      "context",
      "A fragment, where whole frames are carried",
    );
  }
  if ((flags & FLAG_RESET) !== 0) {
    throw new FrameRefused("context", "A reset frame, where none is carried");
  }
  let json;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(payload);
  } catch {
    throw new FrameRefused("malformed", "The frame's payload is not UTF-8");
  }
  let message;
  try {
    message = JSON.parse(json);
  } catch {
    throw new FrameRefused("malformed", "The frame's message is not JSON");
  }
  if (
    message === null ||
    typeof message !== "object" ||
    Array.isArray(message) ||
    typeof message.op !== "string"
  ) {
    throw new FrameRefused(
      "malformed",
      "The frame's message is not an object with a string op",
    );
  }
  const { op } = message;
  if (!seqFits(op, seq)) {
    throw new FrameRefused(
      "context",
      `seq ${seq} cannot carry "${op}": 0 is for hello, welcome, ack and a refusal's close`,
    );
  }
  if (isHandshake(op, seq) !== ((flags & FLAG_HANDSHAKE) !== 0)) {
    throw new FrameRefused(
      "context",
      "HANDSHAKE is set exactly on hello, welcome and a refusal's close",
    );
  }
  if (!fitsFrame(op, seq, sid)) {
    throw new FrameRefused("context", `"${op}" cannot be MAC'd with this sid`);
  }
  return { pn, seq, ack, message, json, key: keyIndex };
}

/** The `hello` nonces seen, each until its `t` leaves the window. */
const helloNonces = new Map();

/** Remembers a `hello` nonce; false when it was seen within the window. */
function rememberNonce(nonce, until, now) {
  for (const [seenNonce, expires] of helloNonces) {
    if (expires <= now) {
      helloNonces.delete(seenNonce);
    }
  }
  if (helloNonces.has(nonce)) {
    return false;
  }
  helloNonces.set(nonce, until);
  return true;
}

/** The session ends, with the code its `close` carries (`null`: none). */
class Closed extends Error {
  constructor(code) {
    super(code ?? "closed");
    this.code = code;
  }
}

/** The sessions open, told when the executor drains. */
const sessions = new Set();

/** One connection: the preface and the handshake, then messages both ways. */
class Session {
  constructor(socket, confidential) {
    this.socket = socket;
    this.confidential = confidential;
    this.buffer = Buffer.alloc(0);
    this.preface = false;
    this.key = SECRETS[0];
    this.sid = "";
    this.sealKey = undefined;
    this.openKey = undefined;
    this.pn = 0;
    this.sent = 0;
    this.received = 0;
    this.acked = 0;
    this.peerPn = -1;
    this.closed = false;
    this.draining = false;
    this.worker = undefined;
    this.running = new Map();
    this.heartbeatMs = CONFIG.heartbeatMs;
    this.ackDelayMs = ACK_DELAY_MS;
    this.ackTimer = undefined;
    this.beat = undefined;
    socket.write(PREFACE);
    socket.on("data", (chunk) => this.receive(chunk));
    socket.on("error", () => this.finish());
    socket.on("close", () => this.finish());
  }

  /** Sends one message: numbered when sequenced, carrying what was received, behind its length. */
  send(message, sid = this.sid) {
    if (this.closed) {
      return;
    }
    const sequenced = !UNSEQUENCED_OPS.has(message.op);
    if (sequenced) {
      this.sent++;
    }
    const handshake = message.op === "welcome";
    const frame = encodeBinary(JSON.stringify(message), {
      sid,
      dir: "e",
      pn: this.pn,
      seq: sequenced ? this.sent : 0,
      ack: this.received,
      key: this.key,
      sealKey: handshake ? undefined : this.sealKey,
    });
    this.pn++;
    this.acked = this.received;
    const length = Buffer.alloc(4);
    length.writeUInt32BE(frame.length);
    this.socket.write(Buffer.concat([length, frame]));
  }

  /** Bytes arrived: the preface first, then each whole frame in turn. */
  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    try {
      if (!this.preface) {
        if (this.buffer.length < PREFACE.length) {
          return;
        }
        if (!this.buffer.subarray(0, PREFACE.length).equals(PREFACE)) {
          throw new Closed(null);
        }
        this.buffer = this.buffer.subarray(PREFACE.length);
        this.preface = true;
      }
      while (!this.closed && this.buffer.length >= 4) {
        const length = this.buffer.readUInt32BE(0);
        if (length < MIN_LENGTH || length > MAX_FRAME_BYTES()) {
          // The protocol closes the connection: no frame can say why.
          throw new Closed(null);
        }
        if (this.buffer.length < 4 + length) {
          return;
        }
        const frame = this.buffer.subarray(4, 4 + length);
        this.buffer = this.buffer.subarray(4 + length);
        if (this.sid === "") {
          this.handshake(frame);
        } else {
          this.frame(frame);
        }
      }
    } catch (error) {
      this.end(error instanceof Closed ? error.code : "INTERNAL");
      if (!(error instanceof Closed)) {
        process.stderr.write(`session failed: ${error?.stack ?? error}\n`);
      }
    }
  }

  /**
   * Refuses a `hello` whose MAC verified: a `close` naming `code` in the
   * `welcome`'s place, at seq 0 with HANDSHAKE, MAC'd with the `hello`'s
   * nonce under the key that verified it, since TCP carries no close reason.
   * A `hello` with no usable nonce gets none. Answers what to throw.
   */
  refuse(code, nonce, extra = {}) {
    if (typeof nonce === "string" && NONCE_PATTERN.test(nonce)) {
      const frame = encodeBinary(
        JSON.stringify({ op: "close", code, ...extra, at: Date.now() }),
        { sid: nonce, dir: "e", pn: this.pn, seq: 0, ack: 0, key: this.key },
      );
      this.pn++;
      const length = Buffer.alloc(4);
      length.writeUInt32BE(frame.length);
      this.socket.write(Buffer.concat([length, frame]));
    }
    return new Closed(null);
  }

  /**
   * Answers a valid `hello` with `welcome`. One that does not verify is
   * refused by closing with no answer: nothing is signed for a stranger.
   */
  handshake(bytes) {
    let opened;
    try {
      opened = openBinary(bytes, {
        sid: "-",
        dir: "g",
        keys: SECRETS,
        maxBytes: MAX_FRAME_BYTES(),
      });
    } catch {
      throw new Closed(null); // SIGNATURE_INVALID, or not a frame at all.
    }
    const hello = opened.message;
    const now = Date.now();
    const { t, nonce } = hello;
    // It verified: from here on, a refusal is signed with the key that did.
    this.key = SECRETS[opened.key];
    if (
      hello.op !== "hello" ||
      hello.role !== "gateway" ||
      typeof nonce !== "string" ||
      !NONCE_PATTERN.test(nonce)
    ) {
      throw this.refuse("VALIDATION", nonce);
    }
    if (
      !Number.isSafeInteger(t) ||
      t < 0 ||
      Math.abs(now - t * 1000) > WINDOW_MS
    ) {
      throw this.refuse("SIGNATURE_TIMESTAMP", nonce);
    }
    if (!rememberNonce(nonce, t * 1000 + WINDOW_MS + 1, now)) {
      throw this.refuse("REPLAYED", nonce);
    }
    if (!Array.isArray(hello.protocols) || !hello.protocols.includes(1)) {
      throw this.refuse("UNSUPPORTED_PROTOCOL", nonce, { supported: [1] });
    }
    this.peerPn = opened.pn;
    const isObject = (value) =>
      value !== null && typeof value === "object" && !Array.isArray(value);
    this.worker = isObject(hello.worker) ? hello.worker : undefined;
    const want = isObject(hello.want) ? hello.want : {};
    const asked = want.heartbeatMs ?? want.keepaliveMs;
    if (Number.isSafeInteger(asked) && asked >= 1) {
      this.heartbeatMs = Math.max(this.heartbeatMs, asked);
    }
    if (Number.isSafeInteger(want.ackDelayMs) && want.ackDelayMs >= 0) {
      this.ackDelayMs = Math.min(want.ackDelayMs, MAX_ACK_DELAY_MS);
    }
    const own = randomBytes(16).toString("base64url");
    const sid = `${nonce}.${own}`;
    // Sealed when the gateway asks, or when nothing else hides the frames.
    const seal = hello.seal === true || !this.confidential;
    const stamp = Date.now();
    this.send(
      {
        op: "welcome",
        v: 1,
        protocol: 1,
        role: "executor",
        nonce: own,
        name: CONFIG.name,
        runtime: `node/${process.versions.node}`,
        sdk: SDK,
        names: Object.keys(HANDLERS),
        maxBatch: CONFIG.maxBatch,
        maxDurationMs: CONFIG.maxDurationMs,
        maxMessageBytes: CONFIG.maxBodyBytes,
        features: {
          cancel: "v1",
          health: "v1",
          canary: "v1",
          "replay-protection": "v1",
          idempotency: "v1",
          fencing: "v1",
          "attempt-status": "v1",
          session: "v1",
        },
        timing: {
          ...(Number.isSafeInteger(want.keepaliveMs) && want.keepaliveMs >= 1
            ? { keepaliveMs: want.keepaliveMs }
            : {}),
          heartbeatMs: this.heartbeatMs,
        },
        capacity: capacity(),
        resumed: null,
        ...(seal ? { seal: true } : {}),
        now: stamp,
        at: stamp,
      },
      nonce,
    );
    this.sid = sid;
    if (seal) {
      const keys = sessionKeys(this.key, sid);
      this.sealKey = keys.e;
      this.openKey = keys.g;
    }
    sessions.add(this);
    this.beat = setInterval(
      () =>
        this.send({
          op: "heartbeat",
          running: [...this.running.values()],
          capacity: capacity(),
          at: Date.now(),
        }),
      this.heartbeatMs,
    );
    if (draining) {
      this.drain();
    }
  }

  /** One frame of the session, after the handshake. */
  frame(bytes) {
    let opened;
    try {
      opened = openBinary(bytes, {
        sid: this.sid,
        dir: "g",
        keys: [this.key],
        openKey: this.openKey,
        maxBytes: MAX_FRAME_BYTES(),
      });
    } catch (error) {
      throw new Closed(
        error instanceof FrameRefused && error.reason === "mac"
          ? "SIGNATURE_INVALID"
          : "VALIDATION",
      );
    }
    if (opened.pn <= this.peerPn) {
      throw new Closed("VALIDATION"); // Sent again by someone else: a stream never reorders.
    }
    this.peerPn = opened.pn;
    if (opened.ack > this.sent) {
      throw new Closed("VALIDATION"); // An acknowledgement of a frame never sent.
    }
    const { seq } = opened;
    if (seq !== 0) {
      if (seq <= this.received) {
        return; // A duplicate.
      }
      if (seq !== this.received + 1) {
        throw new Closed("SEQUENCE_GAP");
      }
      this.received = seq;
      this.scheduleAck();
    }
    this.dispatch(opened.message);
  }

  /** What was received is acknowledged by the next frame sent, or by a bare `ack` after the delay. */
  scheduleAck() {
    if (this.ackTimer !== undefined) {
      return;
    }
    this.ackTimer = setTimeout(() => {
      this.ackTimer = undefined;
      if (this.acked < this.received) {
        this.send({ op: "ack" });
      }
    }, this.ackDelayMs);
  }

  /** Tells the worker to send this session's next attempts elsewhere; what runs is still answered. */
  drain() {
    if (!this.draining) {
      this.draining = true;
      this.send({ op: "close", code: "DRAINING", drain: true, at: Date.now() });
    }
  }

  problem(code, detail) {
    this.send({
      op: "problem",
      problem: {
        type: `urn:bun-jobs:error:${code}`,
        title: TITLES[code] ?? code,
        status: 400,
        code,
        detail,
      },
      fatal: false,
      at: Date.now(),
    });
  }

  dispatch(received) {
    let message = received;
    const { op } = message;
    if (op === "invoke" || op === "cancel" || op === "status") {
      // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
      message = { ...message, v: 1, id: message.id ?? "session" };
      if (
        op === "invoke" &&
        message.worker === undefined &&
        this.worker !== undefined
      ) {
        message.worker = this.worker;
      }
      if (validate(message).length > 0) {
        this.problem(
          "VALIDATION",
          "The message does not match its op's schema",
        );
        return;
      }
    }
    switch (op) {
      case "invoke":
        this.invoke(message);
        return;
      case "cancel":
        cancelJobs(message.jobs, message.reason);
        return;
      case "status":
        this.send({
          op: "status-result",
          jobs: message.jobs.map(statusOf),
          at: Date.now(),
        });
        return;
      case "ping":
        this.send({
          op: "pong",
          id: message.id,
          capacity: capacity(),
          at: Date.now(),
        });
        return;
      case "health": {
        const current = capacity();
        this.send({
          op: "health-result",
          id: message.id,
          ok: current.accepting && !this.draining,
          capacity: current,
          checks: [],
          at: Date.now(),
        });
        return;
      }
      case "close":
        throw new Closed(null);
      case "ack":
      case "problem":
        return;
      default:
        this.problem("UNSUPPORTED_OP", `An executor does not take "${op}"`);
    }
  }

  invoke(envelope) {
    const seen = new Set();
    envelope.jobs.forEach((job, index) => {
      if (seen.has(job.id)) {
        return;
      }
      seen.add(job.id);
      if (this.draining || draining || index >= CONFIG.maxBatch) {
        const code = this.draining || draining ? "DRAINING" : "BUSY";
        this.send({ ...rejected(job, code, 0), at: Date.now() });
        return;
      }
      void this.one(envelope, job);
    });
  }

  async one(envelope, job) {
    const key = `${job.id}#${job.attempt}`;
    let pseq = 0;
    let streamed = false;
    const watch = {
      started: (duplicate) => {
        streamed = true;
        this.running.set(key, {
          job: job.id,
          attempt: job.attempt,
          since: Date.now(),
        });
        this.send({
          op: "accepted",
          job: job.id,
          attempt: job.attempt,
          fence: job.fence,
          ...(duplicate ? { duplicate: true } : {}),
          at: Date.now(),
        });
      },
      event: (event) =>
        this.send(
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
        ),
    };
    let outcome;
    try {
      outcome = await runJob(envelope, job, watch);
    } finally {
      this.running.delete(key);
    }
    // Lines already sent as frames are not sent twice.
    const { logs, ...rest } = outcome;
    this.send({
      ...(streamed || logs === undefined ? rest : outcome),
      at: Date.now(),
    });
  }

  /** Sends `close` when there is a session to send it on, then half-closes: what was sent still arrives. */
  end(code) {
    if (code !== null && code !== undefined && this.sid !== "") {
      this.send({ op: "close", code, at: Date.now() });
    }
    this.finish();
    this.socket.end();
  }

  /** Stops the session's timers; nothing more is sent. */
  finish() {
    this.closed = true;
    clearInterval(this.beat);
    clearTimeout(this.ackTimer);
    sessions.delete(this);
  }
}

/** Whether a TCP peer is this machine. */
function isLoopback(address) {
  if (address === undefined) {
    return false;
  }
  const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
  return plain === "::1" || /^127\./.test(plain);
}

function serveTcp() {
  const unix = process.env.EXECUTOR_UNIX ?? "";
  const certFile = process.env.EXECUTOR_TLS_CERT ?? "";
  const keyFile = process.env.EXECUTOR_TLS_KEY ?? "";
  if ((certFile === "") !== (keyFile === "")) {
    throw new Error("EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together");
  }
  const tls = certFile !== "";
  const accept = (socket, confidential) => {
    if (!unix) {
      // Small frames go out at once, and a dead peer is noticed even on a quiet session.
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 15_000);
    }
    new Session(socket, confidential);
  };
  const server = tls
    ? createTlsServer(
        {
          cert: readFileSync(certFile),
          key: readFileSync(keyFile),
          ALPNProtocols: [ALPN],
        },
        (socket) => accept(socket, true),
      )
    : createNetServer((socket) =>
        accept(socket, unix !== "" || isLoopback(socket.remoteAddress)),
      );
  const report = (url) =>
    process.stdout.write(
      `${JSON.stringify({ listening: url, pid: process.pid })}\n`,
    );
  if (unix) {
    server.listen(unix, () => report(`unix://${unix}`));
  } else {
    server.listen(CONFIG.port, CONFIG.host, () => {
      const { port } = server.address();
      const host = CONFIG.host.includes(":") ? `[${CONFIG.host}]` : CONFIG.host;
      report(`${tls ? "tcp+tls" : "tcp"}://${host}:${port}`);
    });
  }
  process.once("SIGTERM", () => {
    draining = true;
    for (const session of sessions) {
      session.drain();
    }
    const deadline = setTimeout(stop, CONFIG.drainGraceMs);
    onRelease = () => {
      if (inFlight === 0) {
        // The outcomes are written before the slot is released: let them go out.
        setImmediate(stop);
      }
    };
    onRelease();
    function stop() {
      clearTimeout(deadline);
      for (const session of [...sessions]) {
        session.end("DRAINING");
      }
      server.close(() => process.exit(0));
      // A connection that never ends its side would hold the close open.
      setTimeout(() => process.exit(0), 1_000).unref();
    }
  });
}

/** What the self-test's binary inputs give: frames built, frames opened, sealed keys. */
function binarySelfTest(input) {
  const keyFor = (secret, sid, dir) => sessionKeys(secret, sid)[dir];
  return {
    binary: input.binary.map((vector) =>
      encodeBinary(vector.json, {
        sid: vector.sid,
        dir: vector.dir,
        pn: vector.pn ?? 0,
        seq: vector.seq ?? 0,
        ack: vector.ack ?? 0,
        key: vector.secret,
        sealKey: vector.seal
          ? keyFor(vector.secret, vector.sid, vector.dir)
          : undefined,
      }).toString("hex"),
    ),
    binaryOpen: input.binaryOpen.map((vector) => {
      try {
        const opened = openBinary(Buffer.from(vector.frameHex, "hex"), {
          sid: vector.sid,
          dir: vector.dir,
          keys: [vector.secret],
          openKey: vector.sealed
            ? keyFor(vector.secret, vector.sid, vector.dir)
            : undefined,
        });
        return `OK ${opened.json}`;
      } catch (error) {
        if (error instanceof FrameRefused) {
          return error.reason;
        }
        throw error;
      }
    }),
    sealKeys: input.sealKeys.map(({ secret, sid }) => {
      const keys = sessionKeys(secret, sid);
      return { g: keys.g.toString("hex"), e: keys.e.toString("hex") };
    }),
  };
}

// ── The self-test ───────────────────────────────────────────────────────

/** Answers the conformance kit's signing and frame inputs from standard input. */
async function selfTest() {
  const chunks = [];
  for await (const part of process.stdin) {
    chunks.push(part);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const body = (text) => (text === null ? null : Buffer.from(text));
  const answer = {
    sign: input.sign.map((vector) =>
      sign(body(vector.body), {
        direction: vector.direction,
        secrets: vector.secrets,
        nowMs: vector.t * 1000,
        id: vector.id,
      }),
    ),
    verify: input.verify.map((vector) => {
      const result = verify(body(vector.body), vector.header, {
        direction: vector.direction,
        secrets: vector.secrets,
        nowMs: vector.nowMs,
        id: vector.id,
      });
      return result.ok ? "OK" : result.code;
    }),
    secretHash: input.secretHash.map((secret) =>
      createHash("sha256").update(secret).digest("hex"),
    ),
    frames: input.frames.map((vector) =>
      frame(
        vector.sid,
        vector.seq,
        vector.json,
        vector.secret,
        vector.dir,
        vector.ack,
      ),
    ),
    ...(input.binary === undefined ? {} : binarySelfTest(input)),
  };
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}

// ── The server ──────────────────────────────────────────────────────────

/** Requests not yet answered, so a drain waits for their answers too. */
let open = 0;
/** Called whenever a slot or a request finishes, for the drain. */
let onRelease = () => {};

function serve() {
  const server = createServer((req, res) => {
    open++;
    res.on("close", () => {
      open--;
      onRelease();
    });
    route(req, res).catch((error) => {
      process.stderr.write(`request failed: ${error?.stack ?? error}\n`);
      if (!res.headersSent) {
        problem(
          res,
          500,
          "INTERNAL",
          { detail: "The executor failed to answer" },
          null,
        );
      } else {
        res.destroy();
      }
    });
  });
  // An attempt may run for minutes: never time an answer out here.
  server.requestTimeout = 0;
  server.listen(CONFIG.port, CONFIG.host, () => {
    const { port } = server.address();
    const host = CONFIG.host.includes(":") ? `[${CONFIG.host}]` : CONFIG.host;
    process.stdout.write(
      `${JSON.stringify({ listening: `http://${host}:${port}${CONFIG.path || "/"}`, pid: process.pid })}\n`,
    );
  });
  process.once("SIGTERM", () => {
    draining = true;
    const deadline = setTimeout(stop, CONFIG.drainGraceMs);
    onRelease = () => {
      // Every attempt finished and every answer sent, its stream's included.
      if (inFlight === 0 && open === 0) {
        setImmediate(stop);
      }
    };
    onRelease();
    function stop() {
      clearTimeout(deadline);
      for (const log of streams.values()) {
        log.end();
      }
      server.close(() => process.exit(0));
      server.closeAllConnections();
    }
  });
}

if (process.argv.includes("--self-test")) {
  await selfTest();
} else if (process.env.EXECUTOR_BINDING === "tcp") {
  serveTcp();
} else {
  serve();
}
