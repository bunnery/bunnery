/**
 * `idempotency(cache, options)`: `Idempotency-Key` handling for
 * @bunnery/common's `BunRouter` and both HTTP adapters.
 *
 * The first request with a key runs, and its response is kept in the cache;
 * a retry with the same key, from the same caller, with the same request,
 * gets that response again (`Idempotent-Replayed: true`) without the
 * handler running a second time. The key is claimed with the cache driver's
 * lock for as long as the handler runs, so a duplicate that arrives meanwhile
 * is answered 409 rather than run, in this process or any other on the same
 * backend.
 */
// The design: docs/plans/idempotency/README.md §4.1–§4.6.
import type {
  BunRequest,
  BunResponse,
  BunResponseTransformContext,
  Logger,
  NextFunction,
  RouterHandler,
} from "@bunnery/common";
import process from "node:process";
import {
  ConfigError,
  createDeferred,
  isArray,
  parseJson,
  resolveLogger,
} from "@bunnery/common";
import { readError } from "../core/read-error";
import type { CacheLock } from "../core/cache";
import { cacheDriverOf, cacheLockOf } from "../core/cache";
import type { Cache } from "../core/types";
import type { TappedBody } from "./capture";
import { captureBody, tapStream } from "./capture";
import { readHeaderLines } from "./frame";

/** Where the problem answers' `type` points: the guide, at the code's section. */
const GUIDE = "https://bunnery.kingsleyweb.net/cache/idempotency/";

/** A problem this middleware answers: its status and title. */
interface ProblemSpec {
  /** The HTTP status. */
  readonly status: number;
  /** The short, stable title. */
  readonly title: string;
  /** What the client should do, for `detail`. */
  readonly detail: string;
}

/** Every problem the middleware answers, by `code`: one table, so a change to a status is one edit. */
const PROBLEMS = {
  "idempotency-key-missing": {
    status: 400,
    title: "Idempotency key missing",
    detail:
      "This request needs an Idempotency-Key header. Send a new unique key with each operation, and the same key when retrying it.",
  },
  "idempotency-key-invalid": {
    status: 400,
    title: "Idempotency key invalid",
    detail:
      "The Idempotency-Key header must hold one key of visible ASCII characters, bare or as a quoted string, no longer than the server's limit.",
  },
  "idempotency-key-reused": {
    status: 422,
    title: "Idempotency key reused",
    detail:
      "This key was already used for a different request. Use a new key for a new operation.",
  },
  "idempotency-key-in-flight": {
    status: 409,
    title: "Request in progress",
    detail:
      "A request with this key is still being processed. Retry after a moment with the same key.",
  },
  "idempotency-response-unreplayable": {
    status: 409,
    title: "Response cannot be replayed",
    detail:
      "The operation for this key completed, but its response cannot be sent again. Look up the result, or use a new key for a new operation.",
  },
} as const satisfies Record<string, ProblemSpec>;

/** A problem's `code`. */
type ProblemCode = keyof typeof PROBLEMS;

/** The statuses never kept by default besides 5xx: each says "try again", so a retry must run. */
const RETRYABLE = [408, 409, 425, 429];

/** Headers never replayed: per connection, recomputed, or about the original exchange only. */
const NEVER_REPLAYED = [
  "set-cookie",
  "date",
  "age",
  "x-request-id",
  "content-length",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/** A day, the default `ttl`. */
const DAY = 24 * 60 * 60_000;

/** `idempotency()`'s options. Every one is read and checked once, when the middleware is built. */
export interface IdempotencyOptions {
  /**
   * Whose keys these are: `(req) => string | undefined` answers the caller's
   * key space (a user or account id), so one caller's key never replays
   * another caller's response. A request it answers `undefined` for is
   * answered 401. Required: `"global"` shares one key space between every
   * caller, and warns once, since one caller could then read another's
   * response by guessing its key.
   */
  scope:
    | ((req: BunRequest) => string | undefined | Promise<string | undefined>)
    | "global";
  /** The request header holding the key. Defaults to `"idempotency-key"`. */
  header?: string;
  /**
   * Where the key is read instead of the header: `(req) => string | undefined`
   * answers the request's key (such as a field of a body a parser read
   * before this middleware, `req.body.paymentId`), and `undefined` for none,
   * which is what a missing header is: passed through, or answered 400 with
   * `required`. A key is 1 to `maxKeyLength` printable ASCII characters (a
   * space included); another string is answered 400. A deferred body is read
   * first, so `req.body` is there. Not with `header`. The generated OpenAPI
   * document then names no key header for the route, since none is read.
   */
  key?: (req: BunRequest) => string | undefined;
  /** The methods a key is honoured on; any other passes through untouched. Defaults to `["POST", "PATCH"]`. */
  methods?: readonly string[];
  /** Answer 400 to a request of a listed method without a key. Defaults to `false`: no key, no idempotency. */
  required?: boolean;
  /** The longest key accepted, in characters; a longer one is answered 400. Defaults to 255. */
  maxKeyLength?: number;
  /** How long a completed response is kept and replayed, in ms. Defaults to 24 hours. */
  ttl?: number;
  /**
   * How long a claim lasts without renewal, in ms. It is renewed every
   * third of this while the handler runs, so it only lapses when the
   * process holding it is gone; then the next retry runs. Defaults to 30 s.
   */
  lockTtl?: number;
  /**
   * What makes two requests "the same", so that a key reused for a
   * different request is answered 422 instead of replayed. Defaults to the
   * method, the URL (path and query), the `Content-Type` and the body's
   * SHA-256. `false` compares nothing: any request with the key gets the
   * stored response.
   */
  fingerprint?: ((req: BunRequest) => string | Promise<string>) | false;
  /**
   * Which completed responses are kept, by status. Defaults to every status
   * below 500 except 408, 409, 425 and 429. A response not kept releases
   * the key, so a retry runs again.
   */
  store?: (status: number) => boolean;
  /** Headers left out of a replay, beside `Set-Cookie`, `Date`, `Age`, `X-Request-Id`, the length and the hop-by-hop ones, which never are. */
  replayHeaders?: {
    /** More header names to leave out. */
    omit?: readonly string[];
  };
  /** The header that marks a replay, with the value `true`; `false` sends none. Defaults to `"idempotent-replayed"`. */
  replayedHeader?: string | false;
  /**
   * What a duplicate gets while the first request with its key still runs:
   * `"conflict"` answers 409 at once, with `Retry-After: 1`; `{ wait: ms }`
   * holds it until the first finishes, then replays its response (or answers
   * 409 when the wait runs out, or when the first's response was not kept).
   * Waiting holds the duplicate's connection open. Defaults to `"conflict"`.
   */
  inFlight?:
    | "conflict"
    | {
        /** The longest a duplicate is held, in ms. */
        wait: number;
      };
  /**
   * What happens to a streamed response (`res.write()`, a `ReadableStream`):
   * `"refuse"` sends it and keeps nothing, so its key then answers 409
   * `idempotency-response-unreplayable` and never runs again; `{ buffer }`
   * keeps a copy as it is sent, with no delay to its first byte, and
   * replays it when the stream ends within `buffer` bytes. A
   * `text/event-stream` is never kept. Defaults to `"refuse"`.
   */
  streams?:
    | "refuse"
    | {
        /** The largest stream kept, in bytes. */
        buffer: number;
      };
  /**
   * The largest response body kept, in bytes; a larger one is sent but
   * treated as a refused stream. Without it, the cache's own `maxEntryBytes`
   * (4 MiB by default) is the limit: a response the cache will not hold is
   * treated the same way.
   */
  maxBodyBytes?: number;
}

/** A record's state. */
const PENDING = 1;
const DONE = 2;
const UNREPLAYABLE = 3;

/** The record frame: `"B" "I"`, version, state, a u32 meta length (LE), the meta (JSON), the body. */
const MAGIC_0 = 0x42; // "B"
const MAGIC_1 = 0x49; // "I"
const VERSION = 1;
/** Bytes before the meta. */
const PREFIX = 8;

/** A key's record, in one fixed shape. */
class IdempotencyRecord {
  /** `PENDING`, `DONE` or `UNREPLAYABLE`. */
  readonly state: number;
  /** The fingerprint of the request that claimed the key; `""` without fingerprints. */
  readonly fp: string;
  /** The response's status; 0 while pending. */
  readonly status: number;
  /** The response's status text; `""` when it had none. */
  readonly statusText: string;
  /** The kept header lines, `[lower-cased name, value]`. */
  readonly headers: [string, string][];
  /** The body; empty while pending, and for an unreplayable response. */
  readonly body: Uint8Array;

  constructor(
    state: number,
    fp: string,
    status: number,
    statusText: string,
    headers: [string, string][],
    body: Uint8Array,
  ) {
    this.state = state;
    this.fp = fp;
    this.status = status;
    this.statusText = statusText;
    this.headers = headers;
    this.body = body;
  }
}

/** The JSON part of a record's frame. */
interface RecordMeta {
  /** {@link IdempotencyRecord.fp}. */
  fp: string;
  /** {@link IdempotencyRecord.status}. */
  status: number;
  /** {@link IdempotencyRecord.statusText}. */
  statusText: string;
  /** {@link IdempotencyRecord.headers}. */
  headers: [string, string][];
}

/** A record's metadata read back from JSON, or `undefined` when it is not one. */
function readRecordMeta(value: unknown): RecordMeta | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const fp = "fp" in value ? value.fp : undefined;
  const status = "status" in value ? value.status : undefined;
  const statusText = "statusText" in value ? value.statusText : undefined;
  const headers = readHeaderLines(
    "headers" in value ? value.headers : undefined,
  );
  return typeof fp === "string" &&
    typeof status === "number" &&
    typeof statusText === "string" &&
    headers !== undefined
    ? { fp, status, statusText, headers }
    : undefined;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const EMPTY = new Uint8Array(0);

/** Frames a record. */
function encodeRecord(record: IdempotencyRecord): Uint8Array {
  const meta: RecordMeta = {
    fp: record.fp,
    status: record.status,
    statusText: record.statusText,
    headers: record.headers,
  };
  const json = encoder.encode(JSON.stringify(meta));
  const out = new Uint8Array(PREFIX + json.byteLength + record.body.byteLength);
  out[0] = MAGIC_0;
  out[1] = MAGIC_1;
  out[2] = VERSION;
  out[3] = record.state;
  new DataView(out.buffer).setUint32(4, json.byteLength, true);
  out.set(json, PREFIX);
  out.set(record.body, PREFIX + json.byteLength);
  return out;
}

/** Reads a record back; `undefined` for anything that is not one (a value written by something else). */
function decodeRecord(value: unknown): IdempotencyRecord | undefined {
  if (!(value instanceof Uint8Array) || value.byteLength < PREFIX) {
    return undefined;
  }
  const state = value[3];
  if (
    value[0] !== MAGIC_0 ||
    value[1] !== MAGIC_1 ||
    value[2] !== VERSION ||
    state < PENDING ||
    state > UNREPLAYABLE
  ) {
    return undefined;
  }
  const length = new DataView(
    value.buffer,
    value.byteOffset,
    value.byteLength,
  ).getUint32(4, true);
  if (PREFIX + length > value.byteLength) {
    return undefined;
  }
  let meta: RecordMeta | undefined;
  try {
    meta = readRecordMeta(
      parseJson(decoder.decode(value.subarray(PREFIX, PREFIX + length))),
    );
  } catch {
    return undefined;
  }
  if (meta === undefined) {
    return undefined;
  }
  return new IdempotencyRecord(
    state,
    meta.fp,
    meta.status,
    meta.statusText,
    meta.headers,
    value.subarray(PREFIX + length),
  );
}

/**
 * The key a header value holds, or `undefined` when it holds none that is
 * acceptable: a structured-field string (`"…"`, RFC 9651 §3.3.3, with `\"`
 * and `\\` escapes) or a bare key, of 1 to `max` characters of visible ASCII
 * (a space too, inside a key). A char-code loop: no regular expression.
 */
export function parseIdempotencyKey(
  raw: string,
  max: number,
): string | undefined {
  let start = 0;
  let end = raw.length;
  while (
    start < end &&
    (raw.charCodeAt(start) === 32 || raw.charCodeAt(start) === 9)
  ) {
    start++;
  }
  while (
    end > start &&
    (raw.charCodeAt(end - 1) === 32 || raw.charCodeAt(end - 1) === 9)
  ) {
    end--;
  }
  if (start === end) {
    return undefined;
  }
  if (raw.charCodeAt(start) === 34) {
    // A quoted string: unescape, refusing anything RFC 9651 does not allow.
    if (end - start < 2 || raw.charCodeAt(end - 1) !== 34) {
      return undefined;
    }
    let key = "";
    for (let index = start + 1; index < end - 1; index++) {
      let code = raw.charCodeAt(index);
      if (code === 92) {
        index++;
        if (index >= end - 1) {
          return undefined;
        }
        code = raw.charCodeAt(index);
        if (code !== 34 && code !== 92) {
          return undefined;
        }
      } else if (code === 34 || code < 32 || code > 126) {
        return undefined;
      }
      key += String.fromCharCode(code);
    }
    return key.length === 0 || key.length > max ? undefined : key;
  }
  if (end - start > max) {
    return undefined;
  }
  for (let index = start; index < end; index++) {
    const code = raw.charCodeAt(index);
    if (code < 32 || code > 126 || code === 34 || code === 92) {
      return undefined;
    }
  }
  return start === 0 && end === raw.length ? raw : raw.slice(start, end);
}

/** The default fingerprint: method, URL, `Content-Type` and the body's SHA-256, hashed in one pass. */
async function defaultFingerprint(req: BunRequest): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(req.method);
  hasher.update("\n");
  hasher.update(req.originalUrl);
  hasher.update("\n");
  hasher.update(req.headersObj.get("content-type") ?? "");
  hasher.update("\n");
  const body = await bodyBytes(req);
  if (body !== undefined) {
    hasher.update(body);
  }
  return hasher.digest("base64");
}

/** The request's body as received, without consuming it; `undefined` with none. */
async function bodyBytes(req: BunRequest): Promise<Uint8Array | undefined> {
  await req.ready();
  const buffer = req.buffer;
  if (buffer !== undefined) {
    return buffer;
  }
  const request = req.webRequest();
  return request.body === null ? undefined : await request.bytes();
}

/** `record`, completed but no longer replayable: what is kept when its body cannot be. */
function unreplayable(record: IdempotencyRecord): IdempotencyRecord {
  return new IdempotencyRecord(
    UNREPLAYABLE,
    record.fp,
    record.status,
    "",
    [],
    EMPTY,
  );
}

/** Checks a duration option: a positive, finite number of ms. */
function duration(name: string, value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ConfigError(
      `idempotency(): ${name} must be a positive number of milliseconds, got ${String(value)}`,
    );
  }
  return value;
}

/** Whether `name` is a header name (an RFC 9110 token). */
function isHeaderName(name: string): boolean {
  if (name.length === 0) {
    return false;
  }
  for (let index = 0; index < name.length; index++) {
    const code = name.charCodeAt(index);
    const ok =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      "!#$%&'*+-.^_`|~".includes(name[index]);
    if (!ok) {
      return false;
    }
  }
  return true;
}

/**
 * The problems' `detail` when the key comes from the `key` option rather than
 * a header: they say "idempotency key", since the client sends no header.
 */
const KEY_OPTION_DETAILS: Partial<Record<ProblemCode, string>> = {
  "idempotency-key-missing":
    "This request needs an idempotency key. Send a new unique key with each operation, and the same key when retrying it.",
  "idempotency-key-invalid":
    "The idempotency key must be printable ASCII characters, no longer than the server's limit.",
};

/**
 * Whether `key`, answered by the `key` option, is acceptable: 1 to `max`
 * printable ASCII characters (32 to 126). A char-code loop: no regular
 * expression.
 */
function isAcceptableKey(key: string, max: number): boolean {
  if (key.length === 0 || key.length > max) {
    return false;
  }
  for (let index = 0; index < key.length; index++) {
    const code = key.charCodeAt(index);
    if (code < 32 || code > 126) {
      return false;
    }
  }
  return true;
}

/** Answers `code`'s problem (RFC 9457), with `detail` in place of its own when given. */
function answerProblem(
  res: BunResponse,
  code: ProblemCode,
  detail?: string,
): void {
  const spec: ProblemSpec = PROBLEMS[code];
  if (code === "idempotency-key-in-flight") {
    res.setHeader("Retry-After", "1");
  }
  res
    .status(spec.status)
    .type("application/problem+json")
    .send(
      JSON.stringify({
        type: `${GUIDE}#${code}`,
        title: spec.title,
        status: spec.status,
        code,
        detail: detail ?? spec.detail,
      }),
    );
}

/** The 401 for a request `scope` has no caller for. */
function answerUnauthorized(res: BunResponse): void {
  res
    .status(401)
    .type("application/problem+json")
    .send(
      JSON.stringify({
        type: "about:blank",
        title: "Unauthorized",
        status: 401,
      }),
    );
}

/** How often a waiting duplicate reads its key's record again, in ms. */
const WAIT_POLL_MS = 50;

/** Thrown when the cache could neither claim nor read a key: the request cannot be made safe, so it does not run. */
function unavailable(): Error {
  return new Error(
    "idempotency(): the cache failed, so the key could not be claimed; the request was not run",
  );
}

/**
 * Makes a route idempotent by the `Idempotency-Key` header, keeping each
 * key's response in `cache` (see the module header). Mount it after
 * authentication, so `scope` can name the caller, and before what the
 * route must run once:
 *
 * ```ts
 * const once = idempotency(cache, { scope: (req) => req.user?.id });
 * router.post("/payments", requireUser, once, async (req, res) => { … });
 * ```
 *
 * Throws a `ConfigError` at once for a missing or bad option, and for a
 * cache whose driver cannot lock (Cloudflare KV, a `redundant()` cache off
 * its primary): without a lock two processes could both run one key.
 */
export function idempotency(
  cache: Cache,
  options: IdempotencyOptions,
): RouterHandler {
  if (typeof options !== "object" || options === null) {
    throw new ConfigError(
      'idempotency(): options are required, with a scope: (req) => the caller\'s id, or "global"',
    );
  }
  const scopeOption = options.scope;
  if (scopeOption !== "global" && typeof scopeOption !== "function") {
    throw new ConfigError(
      'idempotency(): scope is required: a function answering whose keys these are (a user or account id), or "global" to share one key space between every caller',
    );
  }
  const scope = typeof options.scope === "function" ? options.scope : undefined;
  const header = options.header ?? "idempotency-key";
  if (typeof header !== "string" || !isHeaderName(header)) {
    throw new ConfigError(
      `idempotency(): header must be a header name, got ${JSON.stringify(header)}`,
    );
  }
  const keyOf = options.key;
  if (keyOf !== undefined && typeof keyOf !== "function") {
    throw new ConfigError(
      "idempotency(): key must be a function answering the request's idempotency key, or undefined for none",
    );
  }
  if (keyOf !== undefined && options.header !== undefined) {
    throw new ConfigError(
      "idempotency(): give header or key, not both: key replaces the header lookup",
    );
  }
  const methodList = options.methods ?? ["POST", "PATCH"];
  if (
    !isArray(methodList) ||
    methodList.length === 0 ||
    methodList.some((method) => typeof method !== "string" || method === "")
  ) {
    throw new ConfigError(
      "idempotency(): methods must be a non-empty list of HTTP methods",
    );
  }
  const methods = new Set(methodList.map((method) => method.toUpperCase()));
  const required = options.required ?? false;
  if (typeof required !== "boolean") {
    throw new ConfigError("idempotency(): required must be true or false");
  }
  const maxKeyLength = options.maxKeyLength ?? 255;
  if (!Number.isInteger(maxKeyLength) || maxKeyLength < 1) {
    throw new ConfigError(
      `idempotency(): maxKeyLength must be a positive whole number, got ${String(maxKeyLength)}`,
    );
  }
  const ttl = duration("ttl", options.ttl ?? DAY);
  const lockTtl = duration("lockTtl", options.lockTtl ?? 30_000);
  const fingerprintOption = options.fingerprint ?? defaultFingerprint;
  if (fingerprintOption !== false && typeof fingerprintOption !== "function") {
    throw new ConfigError(
      "idempotency(): fingerprint must be a function or false",
    );
  }
  const fingerprint = fingerprintOption;
  const storeOption = options.store;
  if (storeOption !== undefined && typeof storeOption !== "function") {
    throw new ConfigError(
      "idempotency(): store must be a function of the status",
    );
  }
  // A status lookup, built once: the default policy, or the app's answers.
  const kept = new Uint8Array(600);
  for (let status = 100; status < 600; status++) {
    kept[status] =
      storeOption === undefined
        ? status < 500 && !RETRYABLE.includes(status)
          ? 1
          : 0
        : storeOption(status)
          ? 1
          : 0;
  }
  const omitOption = options.replayHeaders?.omit ?? [];
  if (
    !isArray(omitOption) ||
    omitOption.some((name) => typeof name !== "string")
  ) {
    throw new ConfigError(
      "idempotency(): replayHeaders.omit must be a list of header names",
    );
  }
  const replayedHeader = options.replayedHeader ?? "idempotent-replayed";
  if (
    replayedHeader !== false &&
    (typeof replayedHeader !== "string" || !isHeaderName(replayedHeader))
  ) {
    throw new ConfigError(
      `idempotency(): replayedHeader must be a header name or false, got ${JSON.stringify(replayedHeader)}`,
    );
  }
  const inFlightOption = options.inFlight ?? "conflict";
  let waitMs = 0;
  if (inFlightOption !== "conflict") {
    if (
      typeof inFlightOption !== "object" ||
      inFlightOption === null ||
      typeof inFlightOption.wait !== "number" ||
      !Number.isFinite(inFlightOption.wait) ||
      inFlightOption.wait <= 0
    ) {
      throw new ConfigError(
        'idempotency(): inFlight must be "conflict" or { wait: ms } with a positive wait',
      );
    }
    waitMs = inFlightOption.wait;
  }
  const streamsOption = options.streams ?? "refuse";
  let streamBuffer: number | undefined;
  if (streamsOption !== "refuse") {
    if (
      typeof streamsOption !== "object" ||
      streamsOption === null ||
      typeof streamsOption.buffer !== "number" ||
      !Number.isFinite(streamsOption.buffer) ||
      streamsOption.buffer <= 0
    ) {
      throw new ConfigError(
        'idempotency(): streams must be "refuse" or { buffer: bytes } with a positive buffer',
      );
    }
    streamBuffer = streamsOption.buffer;
  }
  const maxBodyBytes =
    options.maxBodyBytes === undefined
      ? Number.POSITIVE_INFINITY
      : options.maxBodyBytes;
  if (
    typeof maxBodyBytes !== "number" ||
    Number.isNaN(maxBodyBytes) ||
    maxBodyBytes < 0
  ) {
    throw new ConfigError(
      `idempotency(): maxBodyBytes must be a number of bytes, got ${String(maxBodyBytes)}`,
    );
  }
  const omitted = new Set<string>(NEVER_REPLAYED);
  for (const name of omitOption) {
    omitted.add(name.toLowerCase());
  }
  if (replayedHeader !== false) {
    omitted.add(replayedHeader.toLowerCase());
  }
  const driver = cacheDriverOf(cache);
  const lockOf: CacheLock | undefined = cacheLockOf(cache);
  if (lockOf === undefined) {
    throw new ConfigError(
      "idempotency(): this cache's driver cannot lock (capabilities.lock is false), so two processes could both run one key; use a driver with locks (memory, file, SQLite, Redis, SQL, MongoDB, S3, Azure Blob Storage, D1)",
    );
  }
  const lock = lockOf;
  /** Duplicates waiting in this process, by storage key: woken when the key's request finishes here. */
  const waiters = new Map<string, ReturnType<typeof createDeferred<void>>>();
  let logger: Logger | undefined;
  if (scopeOption === "global") {
    logger ??= resolveLogger(undefined);
    logger.warn(
      'idempotency(): scope "global" shares one key space between every caller: anyone who learns or guesses a key gets its response; pass scope: (req) => the caller\'s id instead',
    );
  }
  if (
    driver !== undefined &&
    !driver.capabilities.multiProcess &&
    process.env.NODE_ENV !== "test"
  ) {
    logger ??= resolveLogger(undefined);
    logger.warn(
      "idempotency(): this cache's driver is one process only, so a duplicate that reaches another process runs again; use a shared driver (Redis, SQL, MongoDB) behind several processes",
    );
  }

  /** The cache key for a key in a scope: the scope's length first, so no two pairs collide. */
  const storageKey = (scopeValue: string | undefined, key: string): string =>
    scopeValue === undefined
      ? `g:${key}`
      : `s${String(scopeValue.length)}:${scopeValue}${key}`;

  /** Reads a key's record past any in-process tier; a cache failure reads as none. */
  const read = async (
    storage: string,
  ): Promise<IdempotencyRecord | undefined> =>
    decodeRecord(await cache.get(storage, { tier: "l2" }));

  /** Writes a record for `life` ms. */
  const write = async (
    storage: string,
    record: IdempotencyRecord,
    life: number,
  ): Promise<boolean> =>
    await cache.set(storage, encodeRecord(record), { ttl: life });

  /** Answers a request from an existing record: replay, 409 or 422. */
  const answerRecord = (
    res: BunResponse,
    record: IdempotencyRecord,
    fp: string,
  ): void => {
    if (fingerprint !== false && record.fp !== fp) {
      answerProblem(res, "idempotency-key-reused");
      return;
    }
    if (record.state === PENDING) {
      answerProblem(res, "idempotency-key-in-flight");
      return;
    }
    if (record.state === UNREPLAYABLE) {
      answerProblem(res, "idempotency-response-unreplayable");
      return;
    }
    res.status(record.status);
    if (record.statusText !== "") {
      res.statusText(record.statusText);
    }
    for (const [name, value] of record.headers) {
      res.setHeader(name, value);
    }
    if (replayedHeader !== false) {
      res.setHeader(replayedHeader, "true");
    }
    res.send(record.body);
  };

  /** The kept header lines of a response. */
  const keptHeaders = (headers: Headers): [string, string][] => {
    const lines: [string, string][] = [];
    headers.forEach((value, name) => {
      if (!omitted.has(name)) {
        lines.push([name, value]);
      }
    });
    return lines;
  };

  /** Settles a claim: the record written (or deleted, for `undefined`), then the lock released. */
  const settle = async (
    storage: string,
    owner: string,
    record: IdempotencyRecord | undefined,
  ): Promise<void> => {
    try {
      if (record === undefined) {
        await cache.delete(storage);
      } else if (
        !(await write(storage, record, ttl)) &&
        record.state === DONE
      ) {
        // The cache would not hold it (over its maxEntryBytes, or a failed
        // write): the operation still completed, so it must not run again.
        await write(storage, unreplayable(record), ttl);
      }
    } catch (error) {
      logger ??= resolveLogger(undefined);
      logger.warn("idempotency(): the response could not be kept", { error });
    }
    try {
      await lock.release(storage, owner);
    } catch (error) {
      logger ??= resolveLogger(undefined);
      logger.warn("idempotency(): the claim could not be released", {
        error,
      });
    }
    const wake = waiters.get(storage);
    if (wake !== undefined) {
      waiters.delete(storage);
      wake.resolve();
    }
  };

  /**
   * Under `inFlight: { wait }`: reads the key's record until the request
   * running it finishes, at most `waitMs`, woken at once by a finish in this
   * process. Answers the finished record, or `undefined` when the wait ran
   * out or the running request's response was not kept.
   */
  const awaitRecord = async (
    storage: string,
  ): Promise<IdempotencyRecord | undefined> => {
    const deadline = performance.now() + waitMs;
    let wake = waiters.get(storage);
    if (wake === undefined) {
      wake = createDeferred<void>();
      waiters.set(storage, wake);
    }
    const mine = wake;
    const woken = mine.promise;
    try {
      for (;;) {
        const left = deadline - performance.now();
        if (left <= 0) {
          return undefined;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          woken,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, Math.min(WAIT_POLL_MS, left));
          }),
        ]);
        clearTimeout(timer);
        const record = await read(storage);
        if (record === undefined) {
          return undefined;
        }
        if (record.state !== PENDING) {
          return record;
        }
      }
    } finally {
      // Finished elsewhere, or given up: nothing here will wake it.
      if (waiters.get(storage) === mine) {
        waiters.delete(storage);
      }
    }
  };

  /**
   * Answers a duplicate of a request still running (its pending record, or
   * none when its claim was seen first): 422 for a different request, else
   * 409, or under `inFlight: { wait }` the response once it is kept.
   */
  const answerRunning = async (
    res: BunResponse,
    storage: string,
    record: IdempotencyRecord | undefined,
    fp: string,
  ): Promise<void> => {
    if (record !== undefined && fingerprint !== false && record.fp !== fp) {
      answerProblem(res, "idempotency-key-reused");
      return;
    }
    const finished = waitMs > 0 ? await awaitRecord(storage) : undefined;
    if (finished === undefined) {
      answerProblem(res, "idempotency-key-in-flight");
    } else {
      answerRecord(res, finished, fp);
    }
  };

  /** The keyed path: claim, or answer from the record. */
  const run = async (
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
    key: string,
  ): Promise<void> => {
    let scopeValue: string | undefined;
    if (scope !== undefined) {
      scopeValue = await scope(req);
      if (scopeValue === undefined) {
        answerUnauthorized(res);
        return;
      }
      if (typeof scopeValue !== "string") {
        throw new TypeError(
          `idempotency(): scope must answer a string or undefined, got ${typeof scopeValue}`,
        );
      }
    }
    const storage = storageKey(scopeValue, key);
    const fp = fingerprint === false ? "" : await fingerprint(req);
    const found = await read(storage);
    if (found !== undefined) {
      if (found.state === PENDING) {
        await answerRunning(res, storage, found, fp);
      } else {
        answerRecord(res, found, fp);
      }
      return;
    }
    const owner = Bun.randomUUIDv7();
    const claimed = await lock.acquire(storage, owner, lockTtl);
    if (claimed === undefined) {
      throw unavailable();
    }
    if (!claimed) {
      const holder = await read(storage);
      if (holder === undefined || holder.state === PENDING) {
        await answerRunning(res, storage, holder, fp);
      } else {
        answerRecord(res, holder, fp);
      }
      return;
    }
    // Re-read under the claim: the holder before us may have finished
    // between our first read and our claim.
    const before = await read(storage);
    if (before !== undefined && before.state !== PENDING) {
      await lock.release(storage, owner);
      answerRecord(res, before, fp);
      return;
    }
    if (
      !(await write(
        storage,
        new IdempotencyRecord(PENDING, fp, 0, "", [], EMPTY),
        lockTtl,
      ))
    ) {
      await lock.release(storage, owner);
      throw unavailable();
    }
    let settled = false;
    const startedAt = Date.now();
    const renew = setInterval(
      () => {
        if (settled || Date.now() - startedAt > ttl) {
          clearInterval(renew);
          return;
        }
        void lock.acquire(storage, owner, lockTtl).catch(() => undefined);
        void write(
          storage,
          new IdempotencyRecord(PENDING, fp, 0, "", [], EMPTY),
          lockTtl,
        ).catch(() => undefined);
      },
      Math.max(1, Math.floor(lockTtl / 3)),
    );
    renew.unref?.();
    // A client that leaves stops the renewal: the claim lapses after
    // `lockTtl`, and the next retry runs.
    req.signal.addEventListener("abort", () => clearInterval(renew), {
      once: true,
    });
    res.addResponseTransform(
      {
        transform: (
          response: Response,
          context: BunResponseTransformContext,
        ): Response => {
          if (settled) {
            return response;
          }
          settled = true;
          clearInterval(renew);
          const status = response.status;
          if (kept[status] !== 1) {
            void settle(storage, owner, undefined);
            return response;
          }
          const body = captureBody(response, context);
          const headers = keptHeaders(response.headers);
          const refused = new IdempotencyRecord(
            UNREPLAYABLE,
            fp,
            status,
            "",
            [],
            EMPTY,
          );
          /** The record for a body read whole: kept, or refused past `maxBodyBytes`. */
          const recordOf = (bytes: Uint8Array): IdempotencyRecord =>
            bytes.byteLength > maxBodyBytes
              ? refused
              : new IdempotencyRecord(
                  DONE,
                  fp,
                  status,
                  response.statusText,
                  headers,
                  bytes,
                );
          if (body !== undefined) {
            void Promise.resolve(body).then(
              (bytes) => settle(storage, owner, recordOf(bytes)),
              () => settle(storage, owner, refused),
            );
            return response;
          }
          const source = response.body;
          if (
            streamBuffer === undefined ||
            source === null ||
            (response.headers.get("content-type") ?? "")
              .toLowerCase()
              .startsWith("text/event-stream")
          ) {
            // Streamed and not kept: it completes, but cannot be sent again.
            void settle(storage, owner, refused);
            return response;
          }
          let written: Promise<void> = Promise.resolve();
          // The client's last read waits for the record, so a retry sent
          // once it has the whole answer finds it.
          const tapped = tapStream(source, streamBuffer, () => written);
          written = tapped.bytes.then((bytes: TappedBody) =>
            settle(
              storage,
              owner,
              bytes instanceof Uint8Array ? recordOf(bytes) : refused,
            ),
          );
          return new Response(tapped.stream, {
            status,
            statusText: response.statusText,
            headers: response.headers,
          });
        },
      },
      { first: true, errors: true },
    );
    next();
  };

  /** The `key` option's path: the key it answers, checked, then the run. */
  const fromKeyOption = (
    keyOption: (req: BunRequest) => string | undefined,
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ): Promise<void> | undefined => {
    const key = keyOption(req);
    if (key === undefined) {
      if (required) {
        answerProblem(
          res,
          "idempotency-key-missing",
          KEY_OPTION_DETAILS["idempotency-key-missing"],
        );
      } else {
        next();
      }
      return;
    }
    if (typeof key !== "string") {
      throw new TypeError(
        `idempotency(): key must answer a string or undefined, got ${typeof key}`,
      );
    }
    if (!isAcceptableKey(key, maxKeyLength)) {
      answerProblem(
        res,
        "idempotency-key-invalid",
        KEY_OPTION_DETAILS["idempotency-key-invalid"],
      );
      return;
    }
    return run(req, res, next, key);
  };

  const middleware = function idempotencyMiddleware(
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ): Promise<void> | undefined {
    if (!methods.has(req.method)) {
      next();
      return;
    }
    if (keyOf !== undefined) {
      // A rejection is handed on as itself, or as an `Error` with the value
      // as its `cause` (its text as the message) when something else was
      // thrown.
      const handOn = (error: Error): void => {
        next(error);
      };
      if (req.hasDeferredBody) {
        // The key may be in the body: read it first, as a parser would.
        return req
          .ready()
          .then(() => fromKeyOption(keyOf, req, res, next))
          .catch((error: unknown) => handOn(readError(error)));
      }
      try {
        return fromKeyOption(keyOf, req, res, next)?.catch((error: unknown) =>
          handOn(readError(error)),
        );
      } catch (error) {
        // The key function threw: handed on as the deferred path hands it.
        handOn(readError(error));
        return undefined;
      }
    }
    const raw = req.headersObj.get(header);
    if (raw === null) {
      if (required) {
        answerProblem(res, "idempotency-key-missing");
      } else {
        next();
      }
      return;
    }
    const key = parseIdempotencyKey(raw, maxKeyLength);
    if (key === undefined) {
      answerProblem(res, "idempotency-key-invalid");
      return;
    }
    // Answered so a caller that is not a router (a Nest interceptor) can
    // tell when the middleware has answered without handing on.
    return run(req, res, next, key).catch((error: unknown) => {
      next(readError(error));
    });
  };
  // How a generated OpenAPI document shows the routes it covers: the key's
  // header, its problems, and the `x-bunnery-idempotency` extension a typed
  // client reads. @bunnery/common reads it by this symbol, by value. With
  // `key` no header is read, so none is documented (a client would send one
  // for nothing): the route is documented as a plain one.
  if (keyOf !== undefined) {
    return middleware;
  }
  return Object.assign(middleware, {
    [Symbol.for("@bunnery/common.operationExtensions")]: {
      "x-bunnery-idempotency": {
        header: options.header ?? "Idempotency-Key",
        required,
        methods: [...methods],
      },
    },
  });
}
