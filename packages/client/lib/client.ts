/**
 * `createClient`: the request builder and its pipeline. One call runs, in
 * order:
 *
 * 1. the configuration, merged global → route → call;
 * 2. the URL (params into the path literal, the query serialised as
 *    @bunnery/common's parser reads it) and the body (JSON; a form's fields and
 *    files as `multipart/form-data` or urlencoded; or passed through);
 * 3. one **attempt** per try: a fresh `Request`, the headers of each level
 *    applied in order, the auth token, then the middleware onion, then
 *    `fetch`;
 * 4. **retries** around the attempts, for the configured statuses and
 *    network failures, waiting `Retry-After` or the backoff;
 * 5. **auth refresh** around the retries: a status in `auth.on` runs one
 *    single-flight `refresh()` and sends the request once more;
 * 6. the **result**: a declared status read into `data` or `error` (a
 *    download as the call's `as` asks, a streamed body as an
 *    `AsyncIterable`); an undeclared one thrown (or returned, under
 *    `undeclaredStatus: "result"`).
 *
 * **Validation** wraps it: the params, query and body are
 * checked before the URL is built, the headers on the first attempt before
 * the middleware, and a declared status's body and declared headers after
 * the body is read (the headers alone for a body left unread). The checks
 * live in `./validation`, imported with `import()` only when a call has
 * something to check, so a client with validation off loads neither it nor
 * @bunnery/contract.
 *
 * **Bodies beyond JSON** live in
 * `./bodies`, imported the same way only when a call sends files or a
 * multipart body, or a response streams.
 *
 * A `timeout` covers the request, retries and their waits included (not
 * the iteration of a streamed body, which the caller's `signal` can still
 * end). The client imports nothing at run time but those lazy modules: it
 * is browser-safe, and an HTTP-only bundle carries nothing more.
 */
import type { JsonValue } from "@bunnery/contract";
import type { LineCheck } from "./bodies";
import type { CallKey } from "./idempotency";
import type {
  Carried,
  Client,
  ClientConfig,
  ClientFetchInit,
  ClientFlags,
  ClientMiddleware,
  FlagConfig,
  HeadersOption,
  RequestContext,
  RetryConfig,
  RouteConfig,
  RouteMap,
  SentOptions,
  UndeclaredStatus,
  ValidationConfig,
} from "./types";
import type { CallChecks, Checks } from "./validation";
import {
  ClientError,
  httpError,
  NetworkError,
  TimeoutError,
  UnexpectedStatusError,
  ValidationError,
  readCause,
} from "./errors";
import { buildPath } from "./path";
import { queryPairs, serializeQuery } from "./querystring";
import { backoffDelay, retryAfterMs } from "./retry";

/** `JSON.parse` without a reviver: what it returns is JSON. */
const parseJson: (text: string) => JsonValue = JSON.parse;

/** The page's location in a browser; not declared outside one (Bun's types have no DOM). */
declare const location: { readonly href?: string } | undefined;

/** The page's URL in a browser, where a relative URL resolves; `undefined` elsewhere. */
function pageHref(): string | undefined {
  return typeof location === "object" ? location?.href : undefined;
}

/**
 * A headers object as `Headers` takes it: a member that is `undefined` sends
 * no header (`Headers` would send "undefined"), and any other is sent as its
 * string (a number, a boolean, `null`), as `JSON` gave it before.
 */
function headerRecord(given: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(given))
    if (value !== undefined) out[name] = String(value);
  return out;
}

/** {@link RetryConfig} with every default filled in. */
type ResolvedRetry = Required<RetryConfig>;

/** The built-in retry defaults. */
const DEFAULT_RETRY: Readonly<ResolvedRetry> = Object.freeze({
  attempts: 2,
  methods: Object.freeze(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]),
  on: Object.freeze([408, 429, 500, 502, 503, 504, "network"] as const),
  baseMs: 300,
  maxMs: 10_000,
  jitter: 0.5,
  respectRetryAfter: true,
});

/** The default `timeout`, ms. */
const DEFAULT_TIMEOUT = 30_000;

/** Statuses whose response carries no body. */
const BODILESS = new Set([204, 205, 304]);

/** The verbs, as the client's method names and the upper-case HTTP methods. */
const VERBS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
] as const;

/** Untyped options as the pipeline reads them. */
type RuntimeOptions = SentOptions;

/** The body one call sends, encoded once for every attempt. */
interface Payload {
  /** The body, as `Request` takes it. */
  readonly body?: BodyLike;
  /** Its `content-type`, when the client sets one (a `FormData` sets its own). */
  readonly type?: string;
}

/** The runtime facts of one route the client reads from the manifest. */
interface RouteFacts {
  /** The route's `operationId`. */
  readonly operationId?: string;
  /** Its declared statuses. */
  readonly statuses?: readonly number[];
  /** How a plain-object body is sent. */
  readonly bodyType?: "json" | "multipart" | "urlencoded";
  /** The statuses whose body streams, by framing. */
  readonly chunks?: Readonly<Record<number, "ndjson" | "raw" | undefined>>;
  /** The route's idempotency key header, when it honours one. */
  readonly idempotency?: {
    readonly header: string;
    readonly required?: boolean;
  };
}

/** `./idempotency`, imported by the first call that sends a key. */
let idempotencyModule: Promise<typeof import("./idempotency")> | undefined;
const loadIdempotency = (): Promise<typeof import("./idempotency")> =>
  (idempotencyModule ??= import("./idempotency"));

/** `./bodies`, imported on first use and shared by every client. */
let bodiesModule: Promise<typeof import("./bodies")> | undefined;
const loadBodies = (): Promise<typeof import("./bodies")> =>
  (bodiesModule ??= import("./bodies"));

/** One call's configuration, every level merged. */
interface Resolved {
  /** The timeout, ms, or `false`. */
  timeout: number | false;
  /** The retry settings, or `false`. */
  retry: ResolvedRetry | false;
  /** Whether a declared error status throws. */
  throwOnError: boolean;
  /** What an undeclared status does. */
  undeclaredStatus: UndeclaredStatus;
  /** Headers from each level, in order (client, route, call). */
  headers: (HeadersOption | undefined)[];
  /** The middleware, outermost first. */
  middleware: ClientMiddleware[];
  /** Bun's `fetch` options for the call (its TLS options), or `undefined` for none. */
  fetchInit: ClientFetchInit | undefined;
  /** The call's idempotency key and its header; `undefined` for an unkeyed call. */
  idempotency: CallKey | undefined;
}

/** The refusal of a `tls` option (the client's, or route `key`'s) where there is no Bun. */
const tlsOutsideBun = (key?: string): ClientError =>
  new ClientError(
    `${key ?? "createClient()"}: tls is a Bun option, and this runtime is not Bun`,
    { key },
  );

/**
 * Whether a validation level could turn a check on: an object with any key
 * but `onFailure` that is not `false`. Decides, with the mode and the schema
 * source, whether a call loads the checks at all, so a production client
 * that configures nothing extra never does.
 */
function mayCheck(level: ValidationConfig | false | undefined): boolean {
  return (
    typeof level === "object" &&
    Object.entries(level).some(
      ([name, value]) =>
        name !== "onFailure" && value !== false && value !== undefined,
    )
  );
}

/**
 * The one `process` read here: `process.env.NODE_ENV`. Declared in this
 * module alone (a type, erased), since `lib/` is browser code checked with no
 * Bun or Node types; at run time it is the global, or a bundler's define.
 */
declare const process: {
  /** The environment; only `NODE_ENV` is read. */
  readonly env: Readonly<Record<string, string | undefined>>;
};

/**
 * The mode when the configuration names none: `process.env.NODE_ENV`
 * written out, so a bundler's define replaces it; where nothing replaced it
 * and there is no `process` (a browser), development.
 */
function defaultMode(): "development" | "production" {
  try {
    return process.env.NODE_ENV === "production" ? "production" : "development";
  } catch {
    return "development";
  }
}

/** Retry settings merged over the previous level's; `false` turns them off, a later object back on. */
function mergeRetry(
  levels: readonly (RetryConfig | false | undefined)[],
): ResolvedRetry | false {
  let merged: ResolvedRetry | false = DEFAULT_RETRY;
  for (const level of levels) {
    if (level === undefined) continue;
    if (level === false) {
      merged = false;
      continue;
    }
    const base: ResolvedRetry = merged === false ? DEFAULT_RETRY : merged;
    // Each field named, so every merge builds one shape.
    merged = {
      attempts: level.attempts ?? base.attempts,
      methods: level.methods ?? base.methods,
      on: level.on ?? base.on,
      baseMs: level.baseMs ?? base.baseMs,
      maxMs: level.maxMs ?? base.maxMs,
      jitter: level.jitter ?? base.jitter,
      respectRetryAfter: level.respectRetryAfter ?? base.respectRetryAfter,
    };
  }
  return merged;
}

/** A body as `Request` takes it (the DOM's `BodyInit`, or Bun's). */
type BodyLike = NonNullable<RequestInit["body"]>;

/** A body `fetch` takes as it is, rather than as JSON. */
function isRawBody(body: Carried): body is BodyLike {
  return (
    (typeof FormData !== "undefined" && body instanceof FormData) ||
    (typeof URLSearchParams !== "undefined" &&
      body instanceof URLSearchParams) ||
    (typeof Blob !== "undefined" && body instanceof Blob) ||
    (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body)
  );
}

/**
 * `promise`, or a rejection with the signal's reason when it aborts first:
 * so a timeout or an abort ends the call even when a custom `fetch` (an
 * in-process `router.fetch`, a mock) never looks at `request.signal`.
 */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    // Why the signal aborted is what the call rejects with: a caller may
    // abort with any value, passed on as it is (`abort()` with none gives the
    // platform's `AbortError`, the client's own timeout a `TimeoutError`).
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the abort's reason or the call's failure, passed on as it was given (a caller may abort with any value, as fetch() passes it on)
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the abort's reason or the call's failure, passed on as it was given (a caller may abort with any value, as fetch() passes it on)
        reject(error);
      },
    );
  });
}

/** Waits `ms`, or rejects with the signal's reason when it aborts first. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the abort's reason or the call's failure, passed on as it was given (a caller may abort with any value, as fetch() passes it on)
      reject(signal.reason);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      clearTimeout(timer);
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the abort's reason or the call's failure, passed on as it was given (a caller may abort with any value, as fetch() passes it on)
      reject(signal.reason);
    };
    timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Releases a response the client will not read. */
async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Already read or errored: nothing to release.
  }
}

/** A JSON media type: `application/json`, `application/problem+json`, `…+json`. */
function isJsonType(type: string): boolean {
  return /^application\/(?:[\w.-]+\+)?json\b/i.test(type);
}

/** A body read: its value, whether it is left unread (a stream), and a download's file name (`./bodies`). */
type ReadBody = import("./bodies").ReadBody;

/**
 * Reads a response body as the declared types expect: JSON parsed; text as a
 * string; no body as `undefined`; an event stream left unread (`undefined`,
 * the stream is still on `response.body` for `sse()`, and no whole-body
 * check runs on it); a streamed body (the manifest's
 * `chunks` for the status, or an NDJSON media type) and anything else, a
 * **download**, through `./bodies`' `read`: an `AsyncIterable`, or the
 * download as `as` asks.
 */
async function readBody(
  response: Response,
  method: string,
  key: string,
  as: RuntimeOptions["as"],
  framing?: "ndjson" | "raw",
  check?: LineCheck,
): Promise<ReadBody> {
  if (method === "HEAD" || BODILESS.has(response.status)) {
    await discard(response);
    return { value: undefined };
  }
  const type = response.headers.get("content-type") ?? "";
  if (framing === undefined) {
    if (/^text\/event-stream\b/i.test(type))
      return { value: undefined, unread: true };
    if (isJsonType(type)) {
      const text = await response.text();
      if (!text) return { value: undefined };
      try {
        return { value: parseJson(text) };
      } catch (error) {
        throw new ClientError(
          `${key} answered ${response.status} with a body that is not JSON`,
          { key, cause: readCause(error) },
        );
      }
    }
    if (!type || /^text\//i.test(type)) {
      const text = await response.text();
      return { value: text === "" ? undefined : text };
    }
  }
  return (await loadBodies()).read(
    response,
    as,
    framing,
    check,
    key,
    ClientError,
  );
}

/** The current token and the single-flight refresh, shared by every call of one client. */
class AuthState {
  /** A token `refresh()` returned; wins over `config.token` until the next refresh. */
  #refreshed: string | undefined;
  /** Counts completed refreshes, so a call can tell whether its token is stale. */
  generation = 0;
  /** The refresh in flight, shared by every call that failed meanwhile. */
  #inflight: Promise<boolean> | undefined;

  constructor(private readonly config: ClientConfig["auth"]) {}

  /** The token to send now; `undefined` for none. */
  async token(): Promise<string | undefined> {
    if (this.#refreshed !== undefined) return this.#refreshed;
    const source = this.config?.token;
    const value = typeof source === "function" ? await source() : source;
    return value ?? undefined;
  }

  /** The statuses that trigger a refresh, when a refresh is configured. */
  triggers(status: number): boolean {
    if (!this.config?.refresh) return false;
    return (this.config.on ?? [401]).includes(status);
  }

  /**
   * Refreshes once for every call that failed with the token of `generation`:
   * resolves `true` when there is a new token to retry with. A call whose
   * token a refresh already replaced retries without refreshing again.
   */
  refreshFor(generation: number): Promise<boolean> {
    if (this.#inflight) return this.#inflight;
    if (generation !== this.generation) return Promise.resolve(true);
    const refresh = this.config!.refresh!;
    this.#inflight = (async () => {
      try {
        const next = await refresh();
        if (next === null) return false;
        this.#refreshed = next ?? undefined;
        this.generation++;
        return true;
      } finally {
        this.#inflight = undefined;
      }
    })();
    return this.#inflight;
  }
}

/**
 * Creates a typed client over a route map.
 *
 * ```ts
 * const api = createClient<Routes>({ baseUrl: "/api" });
 * const r = await api.get("/users/:id", { params: { id: "42" } });
 * if (r.ok) r.data.name;
 * ```
 *
 * @typeParam R The route map, keyed `"VERB /path"`.
 * @typeParam F The configuration that decides a call's return type:
 *   `{ throwOnError: true }` and/or `{ undeclaredStatus: "result" }` when the
 *   configuration sets them (the configuration must then match).
 */
export function createClient<
  R extends RouteMap<R>,
  F extends ClientFlags = Record<never, never>,
>(config?: ClientConfig<R> & FlagConfig<F>): Client<R, F>;
export function createClient(
  config: ClientConfig = {},
): Client<Record<string, never>> {
  const auth = new AuthState(config.auth);
  const logger = config.logger ?? console;
  const routes: Readonly<Record<string, RouteConfig | undefined>> =
    config.routes ?? {};
  const manifest: Readonly<Record<string, RouteFacts | undefined>> =
    config.manifest ?? {};
  const development = (config.mode ?? defaultMode()) === "development";
  // `tls` is Bun's fetch option: refused at once where there is no Bun.
  const bun = "Bun" in globalThis;
  if (!bun)
    for (const [key, level] of [
      ["", config] as const,
      ...Object.entries(routes),
    ])
      if (level?.tls !== undefined) throw tlsOutsideBun(key || undefined);

  /** The checks (`./validation`), imported on the first call that may check something. */
  let checks: Promise<Checks> | undefined;
  const loadChecks = (): Promise<Checks> =>
    (checks ??= import("./validation").then((module) =>
      module.createChecks({
        development,
        source: config.schemas,
        logger,
        errors: { ClientError, ValidationError },
      }),
    ));

  const idempotencyMode = config.idempotency ?? true;
  const requestIdHeader = config.requestId ?? "x-request-id";

  /** The configuration for one call, every level merged. */
  const resolve = (
    key: string,
    call: RuntimeOptions,
    idempotency: CallKey | undefined,
  ): Resolved => {
    const route = routes[key] ?? {};
    const tls = call.tls ?? route.tls ?? config.tls;
    return {
      timeout:
        call.timeout ?? route.timeout ?? config.timeout ?? DEFAULT_TIMEOUT,
      retry: mergeRetry([config.retry, route.retry, call.retry]),
      throwOnError: call.throwOnError ?? config.throwOnError ?? false,
      undeclaredStatus:
        call.undeclaredStatus ?? config.undeclaredStatus ?? "throw",
      // The call's `accept` last, so it wins over an `Accept` they set. The
      // idempotency key before the call's own headers: a key set there by
      // hand is the one sent.
      headers: [
        config.headers,
        route.headers,
        idempotency === undefined
          ? undefined
          : { [idempotency.header]: idempotency.key },
        call.headers,
        call.accept ? { accept: call.accept } : undefined,
      ],
      idempotency,
      middleware: [
        ...(config.middleware ?? []),
        ...(route.middleware ?? []),
        ...(call.middleware ?? []),
      ],
      fetchInit: tls === undefined ? undefined : { tls },
    };
  };

  /** The URL for `path` with the call's params and query, `baseUrl` included. */
  const urlFor = (path: string, call: RuntimeOptions, key: string): string => {
    const query = serializeQuery(call.query);
    return `${config.baseUrl ?? ""}${buildPath(path, call.params, key)}${query ? `?${query}` : ""}`;
  };

  /** An absolute URL for `Request`, resolving a relative one where that is safe. */
  const absolute = (url: string, key: string): string => {
    if (/^[a-z][a-z\d+.-]*:/i.test(url)) return url;
    const base = pageHref();
    if (base) return new URL(url, base).href;
    if (config.fetch) return new URL(url, "http://localhost").href;
    throw new ClientError(
      `${key}: "${url}" is relative, and there is no page to resolve it against; give an absolute baseUrl, or a fetch that serves relative requests`,
      { key },
    );
  };

  /** Sends one attempt: a fresh request through the headers, auth and middleware. */
  const attempt = async (
    ctxBase: Omit<RequestContext, "request" | "attempt">,
    url: string,
    payload: Payload,
    resolved: Resolved,
    signal: AbortSignal,
    number: number,
    checkHeaders: ((request: Request) => Promise<void>) | undefined,
  ): Promise<{ response: Response; generation: number }> => {
    // Every field named, `duplex` included, so each attempt builds one
    // shape: a field added after the literal, or a spread, gives a compiled
    // build a shape per path. `fetch` reads an `undefined` member as unset.
    const init: RequestInit & { duplex?: "half" } = {
      method: ctxBase.method,
      credentials: config.credentials ?? "same-origin",
      signal,
      body: payload.body,
      headers:
        payload.type === undefined
          ? undefined
          : { "content-type": payload.type },
      duplex:
        typeof ReadableStream !== "undefined" &&
        payload.body instanceof ReadableStream
          ? "half"
          : undefined,
    };
    const ctx: RequestContext = {
      key: ctxBase.key,
      method: ctxBase.method,
      path: ctxBase.path,
      options: ctxBase.options,
      attempt: number,
      request: new Request(url, init),
    };
    for (const level of resolved.headers) {
      if (level === undefined) continue;
      const given = typeof level === "function" ? await level(ctx) : level;
      // An object's `undefined` sends no header (`Headers` would send
      // "undefined"), and a number or boolean is sent as its string: JSON
      // drops the one and keeps the other for `Headers` to write.
      new Headers(
        Array.isArray(given) || given instanceof Headers
          ? given
          : headerRecord(given),
      ).forEach((value, name) => {
        ctx.request.headers.set(name, value);
      });
    }
    // A new request id per attempt, so the server's logs tell them apart
    // (none on a page that is not secure, where a browser has no
    // `crypto.randomUUID`).
    if (requestIdHeader !== false) {
      const id = crypto.randomUUID?.();
      if (id !== undefined && !ctx.request.headers.has(requestIdHeader))
        ctx.request.headers.set(requestIdHeader, id);
    }
    const generation = auth.generation;
    const token = await auth.token();
    if (token !== undefined && !ctx.request.headers.has("authorization"))
      ctx.request.headers.set("authorization", `Bearer ${token}`);
    // The headers as they are sent, checked once, before any middleware.
    if (number === 1 && checkHeaders !== undefined)
      await checkHeaders(ctx.request);

    const run = async (index: number): Promise<Response> => {
      const middleware = resolved.middleware[index];
      if (middleware) return middleware(ctx, () => run(index + 1));
      // A signal aborted before the send: never hand a custom fetch a dead request.
      signal.throwIfAborted();
      try {
        const send = config.fetch ?? fetch;
        return await abortable(
          resolved.fetchInit === undefined
            ? send(ctx.request)
            : send(ctx.request, resolved.fetchInit),
          signal,
        );
      } catch (error) {
        // Only a rejected fetch is a network failure; an abort stays one.
        signal.throwIfAborted();
        throw new NetworkError(`${ctx.key}: fetch failed`, {
          key: ctx.key,
          cause: readCause(error),
        });
      }
    };
    return { response: await run(0), generation };
  };

  /** Attempts with retries: statuses, network failures, `Retry-After`, backoff. */
  const withRetries = async (
    ctxBase: Omit<RequestContext, "request" | "attempt">,
    url: string,
    payload: Payload,
    resolved: Resolved,
    signal: AbortSignal,
    first: number,
    checkHeaders?: (request: Request) => Promise<void>,
  ): Promise<{ response: Response; generation: number; attempts: number }> => {
    // A keyed call is retryable whatever its method: the server answers a
    // repeat from the first run.
    const keyed = resolved.idempotency !== undefined;
    const retry =
      resolved.retry !== false &&
      (keyed ||
        resolved.retry.methods.some(
          (method) => method.toUpperCase() === ctxBase.method,
        )) &&
      !(
        typeof ReadableStream !== "undefined" &&
        payload.body instanceof ReadableStream
      )
        ? resolved.retry
        : undefined;
    for (let tries = 1; ; tries++) {
      const number = first + tries - 1;
      let outcome: { response: Response; generation: number } | undefined;
      let failure: NetworkError | undefined;
      try {
        outcome = await attempt(
          ctxBase,
          url,
          payload,
          resolved,
          signal,
          number,
          checkHeaders,
        );
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof NetworkError)) throw error;
        failure = error;
      }
      if (!retry || tries > retry.attempts) {
        if (outcome) return { ...outcome, attempts: number };
        throw failure!;
      }
      if (outcome) {
        const { response } = outcome;
        if (
          !(keyed
            ? await (await loadIdempotency()).retries(response, retry.on)
            : retry.on.includes(response.status))
        )
          return { ...outcome, attempts: number };
        const after = retry.respectRetryAfter
          ? retryAfterMs(response.headers.get("retry-after"))
          : undefined;
        const delay =
          after === undefined
            ? backoffDelay(tries, retry)
            : Math.min(after, retry.maxMs);
        await discard(response);
        logger.debug(
          `${ctxBase.key}: ${response.status}, retry ${tries} of ${retry.attempts} in ${Math.round(delay)} ms`,
        );
        await sleep(delay, signal);
        continue;
      }
      if (!retry.on.includes("network")) throw failure!;
      const delay = backoffDelay(tries, retry);
      logger.debug(
        `${ctxBase.key}: network failure, retry ${tries} of ${retry.attempts} in ${Math.round(delay)} ms`,
      );
      await sleep(delay, signal);
    }
  };

  /** Turns a response into the call's value. */
  const finish = async (
    response: Response,
    key: string,
    method: string,
    resolved: Resolved,
    callChecks: CallChecks | undefined,
    as: RuntimeOptions["as"],
  ): Promise<Carried> => {
    const status = response.status;
    // By lower-case name; a repeated header arrives joined, as `get` joins it.
    const headers = Object.fromEntries(response.headers);
    const facts = manifest[key];
    const declared = facts?.statuses;
    if (declared && !declared.includes(status)) {
      if (resolved.throwOnError || resolved.undeclaredStatus === "throw")
        throw new UnexpectedStatusError(response, declared, key);
      const error = (await readBody(response, method, key, as)).value;
      return { ok: false, status, error, headers, response };
    }
    // A streamed body is read as it is iterated, an NDJSON line checked as
    // the status's response (other-transports.md §4); an unread one is not
    // checked whole (a check would have to read it).
    const read = await readBody(
      response,
      method,
      key,
      as,
      facts?.chunks?.[status],
      callChecks && ((line) => callChecks.response(status, line)),
    );
    const filename = read.filename;
    // The declared headers (§5.6) are checked with the body, in one error;
    // alone for a body left unread, before it is handed on.
    let body = read.value;
    if (callChecks !== undefined && read.unread) {
      try {
        await callChecks.responseHeaders(status, response.headers);
      } catch (error) {
        await discard(response);
        throw error;
      }
    } else if (callChecks !== undefined)
      body = await callChecks.response(status, read.value, response.headers);
    const ok = status >= 200 && status < 300;
    if (resolved.throwOnError) {
      if (ok) return body;
      throw httpError(status, body, response, key);
    }
    return ok
      ? {
          ok,
          status,
          data: body,
          ...(filename === undefined ? {} : { filename }),
          headers,
          response,
        }
      : { ok, status, error: body, headers, response };
  };

  /**
   * Encodes the body once for every attempt: files, or a plain object for a
   * multipart route, as `FormData`; a plain object for an urlencoded route as a
   * form; a `FormData`, `URLSearchParams`, `Blob`, buffer or stream as it is;
   * anything else as JSON.
   */
  const encode = async (
    options: RuntimeOptions,
    multipart: boolean,
    bodyType: RouteFacts["bodyType"],
  ): Promise<Payload> => {
    const body = options.body;
    if (multipart)
      return {
        body: (await loadBodies()).formDataOf(queryPairs(body), options.files),
      };
    if (body === undefined) return {};
    if (isRawBody(body)) return { body };
    if (bodyType === "urlencoded" && typeof body === "object" && body !== null)
      return {
        body: serializeQuery(body),
        type: "application/x-www-form-urlencoded",
      };
    return { body: JSON.stringify(body), type: "application/json" };
  };

  /** Runs one call by route key. */
  const call = async (
    key: string,
    given: RuntimeOptions = {},
  ): Promise<Carried> => {
    const space = key.indexOf(" ");
    if (space < 1)
      throw new ClientError(`"${key}" is not a route key ("VERB /path")`, {
        key,
      });
    const method = key.slice(0, space).toUpperCase();
    const path = key.slice(space + 1);
    if (given.tls !== undefined && !bun) throw tlsOutsideBun(key);
    // A key, made once for every attempt: the call's own, or a new one
    // where the client sends one (the manifest's mark, or "all-unsafe").
    const marked = manifest[key]?.idempotency?.header;
    const resolved = resolve(
      key,
      given,
      given.idempotencyKey !== undefined ||
        (marked !== undefined && idempotencyMode !== false) ||
        (idempotencyMode === "all-unsafe" &&
          (method === "POST" || method === "PATCH"))
        ? (await loadIdempotency()).keyFor(
            key,
            given.idempotencyKey,
            marked,
            ClientError,
          )
        : undefined,
    );
    const levels = [config.validate, routes[key]?.validate, given.validate];
    const callChecks =
      (development && config.schemas !== undefined) || levels.some(mayCheck)
        ? (await loadChecks())(key, levels)
        : undefined;
    const bodyType = manifest[key]?.bodyType;
    const hasFiles =
      given.files !== undefined &&
      given.files !== null &&
      Object.values(given.files).some((file) => file != null);
    const multipart =
      hasFiles ||
      (bodyType === "multipart" &&
        typeof given.body === "object" &&
        given.body !== null &&
        !isRawBody(given.body));
    // Every file a named `File` before it is checked and sent (`./bodies`).
    const input: RuntimeOptions = hasFiles
      ? {
          ...given,
          files: (await loadBodies()).normaliseFiles(given.files!),
        }
      : given;
    // What is sent: the call's options, with a passing BYO schema's output.
    const options =
      callChecks === undefined
        ? input
        : await callChecks.request(input, isRawBody(input.body));
    const url = absolute(urlFor(path, options, key), key);
    const payload = await encode(options, multipart, bodyType);

    const timeout = new AbortController();
    const ms = resolved.timeout;
    const timer =
      ms === false
        ? undefined
        : setTimeout(() => timeout.abort(new TimeoutError(ms, key)), ms);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeout.signal])
      : timeout.signal;
    const ctxBase = { key, method, path, options };
    try {
      let { response, generation, attempts } = await withRetries(
        ctxBase,
        url,
        payload,
        resolved,
        signal,
        1,
        callChecks?.headers,
      );
      if (
        auth.triggers(response.status) &&
        (await auth.refreshFor(generation))
      ) {
        await discard(response);
        ({ response, generation, attempts } = await withRetries(
          ctxBase,
          url,
          payload,
          resolved,
          signal,
          attempts + 1,
        ));
      }
      return await finish(
        response,
        key,
        method,
        resolved,
        callChecks,
        options.as,
      );
    } catch (error) {
      // Whichever aborted first, the caller or the timeout (the combined
      // signal keeps the first reason), over whatever the abort caused.
      signal.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  // Every member a function, but for the configuration, an object too.
  const client: Record<string | symbol, object> = {
    request: call,
    url: (path: string, options: RuntimeOptions = {}) =>
      urlFor(path, options, path),
    // The configuration, for a transport in another entry (`./sse` reads
    // its validation, schemas, mode and logger): under a registered symbol,
    // so that entry imports nothing of this module.
    [Symbol.for("@bunnery/client")]: config,
  };
  for (const verb of VERBS) {
    const method = verb.toUpperCase();
    client[verb] = (path: string, options?: RuntimeOptions) =>
      call(`${method} ${path}`, options);
  }

  const byOperation = new Map<string, string>();
  for (const [key, facts] of Object.entries(manifest)) {
    if (facts?.operationId) byOperation.set(facts.operationId, key);
  }
  client.op = new Proxy(
    {},
    {
      get: (_target, name) => {
        if (typeof name !== "string") return undefined;
        const key = byOperation.get(name);
        if (!key) {
          return () =>
            Promise.reject(
              new ClientError(
                `No operation "${name}" in the client's manifest`,
              ),
            );
        }
        return (options?: RuntimeOptions) => call(key, options);
      },
    },
  );
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/consistent-type-assertions -- createClient()'s facade: the untyped core under the route map's types, which TypeScript cannot check against a parsed response; the optional `validate:` checks it at run time
  return client as unknown as Client<Record<string, never>>;
}
