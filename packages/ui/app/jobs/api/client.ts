import type { JsonValue } from "@bunnery/contract";
import type { JobsUiConfig } from "../../../lib/jobs/browser/config.ts";
import type {
  MetaDto,
  Overview,
  PausedResult,
  Permissions,
  QueueList,
  QueueThroughput,
  WorkerList,
} from "./types";
import { readError } from "@bunnery/contract";
import { JSON_METHODS, MUTATING_METHODS } from "./contract";
import { ApiError, errorFromResponse, isJsonType, tryParse } from "./errors";
import { typedModule } from "./typedModule";

/** An HTTP method the client sends. */
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** A scalar query value. */
export type QueryScalar = string | number | boolean;

/**
 * A query-string value: arrays become repeated keys (`state=a&state=b`), an
 * empty array becomes `key=` (the API reads that as `[]`), and `undefined` /
 * `null` are left out.
 */
export type QueryValue =
  QueryScalar | readonly QueryScalar[] | null | undefined;

/** The query of one request. */
export type QueryParams = Readonly<Record<string, QueryValue>>;

/** Options of one {@link ApiClient.request}. */
export interface RequestOptions {
  /** Query parameters; see {@link QueryValue}. */
  query?: QueryParams;
  /** A JSON body. `undefined` sends none (the `Content-Type` still goes on POST/PUT/PATCH). */
  body?: JsonValue;
  /** Aborts the request (TanStack Query passes one). An abort rejects with the fetch's own `AbortError`, never an {@link ApiError}. */
  signal?: AbortSignal;
}

/** One response as {@link ApiClient.requestRaw} resolves it. */
export interface RawResponse {
  /** Whether the status is 2xx. */
  ok: boolean;
  /** The HTTP status received. */
  status: number;
  /** The status text received (often `""` over HTTP/2). */
  statusText: string;
  /** The response headers the caller can see, lower-cased names in alphabetical order. A browser hides `Set-Cookie`, and cross-origin ones not in `Access-Control-Expose-Headers`. */
  headers: Record<string, string>;
  /** The body: parsed JSON when the `Content-Type` is JSON and it parses, the text otherwise, `undefined` when empty. */
  body: JsonValue | undefined;
  /** For a non-2xx status, the {@link ApiError} `request` would have thrown (a problem's fields verbatim); `undefined` on success. */
  error: ApiError | undefined;
  /** Milliseconds from sending to the body having been read. */
  durationMs: number;
}

/** The `fetch` the client calls; injectable for tests and non-browser hosts. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Options of {@link createApiClient}. */
export interface ApiClientOptions {
  /** The `fetch` to use. Defaults to `globalThis.fetch`, looked up per call so a test can replace it. */
  fetch?: FetchLike;
}

/** Query for `GET /meta/permissions`: ask about one queue or runner. */
export interface PermissionsTarget {
  /** A queue name, passed to queue-side actions. */
  queue?: string;
  /** A runner id, passed to runner actions. */
  runner?: string;
}

/** A typed client for the @bunnery/jobs management API. */
export interface ApiClient {
  /** The API base URL requests are prefixed with. */
  readonly base: string;
  /**
   * The `fetch` every request goes through: the injected one, else
   * `globalThis.fetch`, looked up per call. The typed client
   * (`api/typed.ts`) sends through it too, so a test's mock sees both.
   */
  readonly fetch: FetchLike;
  /**
   * The headers a request with `method` carries: `Accept: application/json`,
   * `Content-Type: application/json` on POST/PUT/PATCH (even without a body,
   * which the API's `requireJson` needs), and the CSRF header on every
   * mutation when `csrfHeader` is configured. The one place those rules live.
   */
  headers: (method: string) => Record<string, string>;
  /**
   * Sends one request to a path no route types (an API document that
   * `meta.docs` names, the docs section's try-it); resolves the parsed JSON
   * (or `undefined` for a 204 or an empty body), rejects with an
   * {@link ApiError}. Every route the UI calls itself goes through the
   * typed client (`api/typed.ts`) instead.
   */
  request: (
    method: HttpMethod,
    path: string,
    options?: RequestOptions,
  ) => Promise<JsonValue | undefined>;
  /**
   * Sends one request like {@link ApiClient.request}, with the same headers,
   * credentials and problem+json parsing, and resolves the whole response
   * instead of only its body. An error status **resolves** (with `ok: false`
   * and the {@link ApiError} `request` would have thrown in `error`); only a
   * network failure rejects (an {@link ApiError} of kind `network`), and an
   * abort rejects with the fetch's own `AbortError`.
   */
  requestRaw: (
    method: HttpMethod,
    path: string,
    options?: RequestOptions,
  ) => Promise<RawResponse>;
  /** `GET /meta`. */
  getMeta: (signal?: AbortSignal) => Promise<MetaDto>;
  /** `GET /meta/permissions`. */
  getPermissions: (
    target?: PermissionsTarget,
    signal?: AbortSignal,
  ) => Promise<Permissions>;
  /** `GET /overview`; `minutes` is the throughput window (1..1440, API default 60). */
  getOverview: (minutes?: number, signal?: AbortSignal) => Promise<Overview>;
  /** `GET /queues` (first page); `search` is a case-insensitive name substring. Paged lists use `listQueuesPage` in `api/queues.ts`. */
  listQueues: (search?: string, signal?: AbortSignal) => Promise<QueueList>;
  /** `GET /queues/:queue/throughput`. */
  getQueueThroughput: (
    queue: string,
    minutes?: number,
    signal?: AbortSignal,
  ) => Promise<QueueThroughput>;
  /** `GET /workers`. */
  listWorkers: (signal?: AbortSignal) => Promise<WorkerList>;
  /** `POST /queues/:queue/pause` (bodiless). */
  pauseQueue: (queue: string) => Promise<PausedResult>;
  /** `POST /queues/:queue/resume` (bodiless). */
  resumeQueue: (queue: string) => Promise<PausedResult>;
}

/** The value sent in the CSRF header. The API accepts any non-empty value (contract §3.2). */
export const CSRF_HEADER_VALUE = "1";

/** Serialises a query: repeated keys for arrays, `undefined`/`null` skipped. Returns `""` or `"?…"`. */
export function serializeQuery(query: QueryParams | undefined): string {
  if (!query) {
    return "";
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (typeof value === "object") {
      // A list: the only object a QueryValue holds.
      if (value.length === 0) {
        params.append(key, "");
      }
      for (const item of value) {
        params.append(key, String(item));
      }
      continue;
    }
    params.append(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Percent-encodes one path segment (queue names, job ids — `/` becomes `%2F`). */
export function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Whether a thrown value is the fetch's `AbortError`, which must propagate untouched. */
function isAbortError(value: unknown): value is Error | DOMException {
  return (
    (value instanceof Error ||
      (typeof DOMException !== "undefined" && value instanceof DOMException)) &&
    value.name === "AbortError"
  );
}

/**
 * Creates the API client for a resolved {@link JobsUiConfig}.
 *
 * Every request carries `Accept: application/json` and
 * `credentials: "same-origin"`; POST/PUT/PATCH always carry
 * `Content-Type: application/json`, **even without a body** (the API's
 * `requireJson` answers 415 otherwise); every mutation (POST/PUT/PATCH/DELETE)
 * carries `config.csrfHeader: 1` when one is configured.
 */
export function createApiClient(
  config: Pick<JobsUiConfig, "apiBase" | "csrfHeader">,
  options: ApiClientOptions = {},
): ApiClient {
  const base = config.apiBase.replace(/\/+$/, "");

  /** The headers of one request: every header rule lives here. */
  function headersFor(method: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (JSON_METHODS.has(method)) {
      headers["Content-Type"] = "application/json";
    }
    if (config.csrfHeader && MUTATING_METHODS.has(method)) {
      headers[config.csrfHeader] = CSRF_HEADER_VALUE;
    }
    return headers;
  }

  /** The transport, looked up per call so a test can replace it. */
  const fetchVia: FetchLike = (input, init) =>
    (options.fetch ?? globalThis.fetch)(input, init);

  /** Builds the URL and `RequestInit` of one request. */
  function prepare(
    method: HttpMethod,
    path: string,
    { query, body, signal }: RequestOptions,
  ): { url: string; init: RequestInit } {
    const url = `${base}${path}${serializeQuery(query)}`;
    const init: RequestInit = {
      method,
      headers: headersFor(method),
      credentials: "same-origin",
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    if (signal) {
      init.signal = signal;
    }
    return { url, init };
  }

  /** Calls `fetch`; a failure other than an abort becomes a `network` {@link ApiError}. */
  async function send(
    url: string,
    init: RequestInit,
    path: string,
  ): Promise<Response> {
    try {
      return await fetchVia(url, init);
    } catch (error) {
      if (init.signal?.aborted === true || isAbortError(error)) {
        throw error;
      }
      throw new ApiError({
        kind: "network",
        status: 0,
        code: "NETWORK_ERROR",
        title: "The API could not be reached",
        detail: error instanceof Error ? error.message : String(error),
        instance: path,
        cause: readError(error),
      });
    }
  }

  async function request(
    method: HttpMethod,
    path: string,
    requestOptions: RequestOptions = {},
  ): Promise<JsonValue | undefined> {
    const { url, init } = prepare(method, path, requestOptions);
    const response = await send(url, init, path);

    if (response.status === 204 || response.status === 205) {
      return undefined;
    }
    const text = await response.text();
    if (!response.ok) {
      throw errorFromResponse(response, text, path);
    }
    if (text === "") {
      return undefined;
    }
    const parsed = isJsonType(response.headers.get("content-type") ?? "")
      ? tryParse(text)
      : undefined;
    if (!parsed) {
      throw new ApiError({
        kind: "parse",
        status: response.status,
        code: "INVALID_RESPONSE",
        title: "The API answered something other than JSON",
        detail: text.trim().slice(0, 300) || undefined,
        instance: path,
      });
    }
    return parsed.value;
  }

  async function requestRaw(
    method: HttpMethod,
    path: string,
    requestOptions: RequestOptions = {},
  ): Promise<RawResponse> {
    const { url, init } = prepare(method, path, requestOptions);
    const started = performance.now();
    const response = await send(url, init, path);
    const text =
      response.status === 204 || response.status === 205
        ? ""
        : await response.text();
    const durationMs = performance.now() - started;
    const parsed =
      text !== "" && isJsonType(response.headers.get("content-type") ?? "")
        ? tryParse(text)
        : undefined;
    const headers: Record<string, string> = {};
    for (const [name, value] of [...response.headers.entries()].sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    )) {
      headers[name.toLowerCase()] = value;
    }
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers,
      body: parsed ? parsed.value : text === "" ? undefined : text,
      error: response.ok ? undefined : errorFromResponse(response, text, path),
      durationMs,
    };
  }

  const client: ApiClient = {
    base,
    fetch: fetchVia,
    headers: headersFor,
    request,
    requestRaw,
    getMeta: async (signal) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(typedApi(client).client.get("/meta", { signal }), "/meta");
    },
    getPermissions: async (target, signal) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.get("/meta/permissions", {
          query: { queue: target?.queue, runner: target?.runner },
          signal,
        }),
        "/meta/permissions",
      );
    },
    getOverview: async (minutes, signal) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.get("/overview", {
          query: { minutes },
          signal,
        }),
        "/overview",
      );
    },
    listQueues: async (search, signal) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.get("/queues", {
          // An empty search is the same as none; the key is left out.
          query: { search: search || undefined },
          signal,
        }),
        "/queues",
      );
    },
    getQueueThroughput: async (queue, minutes, signal) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.get("/queues/:queue/throughput", {
          params: { queue },
          query: { minutes },
          signal,
        }),
        `/queues/${segment(queue)}/throughput`,
      );
    },
    listWorkers: async (signal) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.get("/workers", { signal }),
        "/workers",
      );
    },
    pauseQueue: async (queue) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.post("/queues/:queue/pause", {
          params: { queue },
        }),
        `/queues/${segment(queue)}/pause`,
      );
    },
    resumeQueue: async (queue) => {
      const { dataOf, typedApi } = await typedModule();
      return dataOf(
        typedApi(client).client.post("/queues/:queue/resume", {
          params: { queue },
        }),
        `/queues/${segment(queue)}/resume`,
      );
    },
  };
  return client;
}
