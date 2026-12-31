/**
 * The @bunnery/cache Worker (`@bunnery/cache/cloudflare-worker`): the
 * Cloudflare drivers' production transport. Deploy it with your KV namespace
 * and D1 database bound, and point the driver's `endpoint` at it:
 *
 * ```ts
 * // src/index.ts of a Worker project
 * export { default } from "@bunnery/cache/cloudflare-worker";
 * ```
 *
 * ```toml
 * # wrangler.toml
 * name = "bun-cache"
 * main = "src/index.ts"
 * compatibility_date = "2026-07-01"
 * kv_namespaces = [{ binding = "CACHE_KV", id = "<namespace id>" }]
 * d1_databases = [{ binding = "CACHE_DB", database_name = "cache", database_id = "<database id>" }]
 * ```
 *
 * and `wrangler secret put BUN_CACHE_PROXY_TOKEN`. The driver then takes
 * `endpoint: "https://bun-cache.<you>.workers.dev"`, that secret as
 * `apiToken`, and the **binding's name** as `namespaceId` (`"CACHE_KV"`) or
 * `databaseId` (`"CACHE_DB"`).
 *
 * It answers the subset of the Cloudflare REST API's KV and D1 data paths
 * the drivers use, in the same shapes, over the bindings — so the driver's
 * client is one client, and the tests run this very file in workerd
 * (miniflare). Unlike the REST API it is not capped at 1,200 requests per
 * five minutes (measured):
 *
 * - `GET|PUT|DELETE /storage/kv/namespaces/<binding>/values/<key>` (a `PUT`
 *   takes the raw body and `expiration`/`expiration_ttl`; no metadata),
 * - `GET /storage/kv/namespaces/<binding>/keys?prefix&limit&cursor`,
 * - `PUT /storage/kv/namespaces/<binding>/bulk` (`[{ key, value, base64?,
 *   expiration?, expiration_ttl? }]`), `POST …/bulk/get` (`{ keys, type? }`,
 *   text or JSON), `POST …/bulk/delete` (`[key, …]`),
 * - `POST /d1/database/<binding>/query` and `…/raw` (`{ sql, params? }` or
 *   `{ batch: [{ sql, params? }] }`, string parameters only, one statement
 *   each; a batch runs as `DB.batch()`, one transaction).
 *
 * A path may carry the REST API's `/client/v4/accounts/<id>` in front; it is
 * ignored. Every request needs `Authorization: Bearer <BUN_CACHE_PROXY_TOKEN>`;
 * with the secret unset the Worker refuses everything. A binding name must
 * name a KV namespace (or a D1 database) binding: the Worker never answers
 * with any other part of its environment.
 *
 * This file runs on Cloudflare's runtime: it imports nothing, and uses only
 * web-standard APIs, so it bundles as it is.
 */

/** A JSON value, as a request body or a KV `json` read holds one. */
type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A D1 column's value: text, a number, `null`, or a blob. */
type D1Value = string | number | null | ArrayBuffer;

/** The KV binding methods the Worker calls (Cloudflare's `KVNamespace`, structurally). */
interface KvBinding {
  /** One value as bytes, or several as text (`bulk/get`). */
  get: ((
    key: string,
    options: { type: "arrayBuffer" },
  ) => Promise<ArrayBuffer | null>) &
    ((
      keys: string[],
      options: { type: "text" | "json" },
    ) => Promise<Map<string, JsonValue>>);
  /** Writes a value. */
  put: (
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: { expiration?: number; expirationTtl?: number },
  ) => Promise<void>;
  /** Deletes a key. */
  delete: (key: string) => Promise<void>;
  /** Lists keys. */
  list: (options?: {
    prefix?: string;
    limit?: number;
    cursor?: string;
  }) => Promise<{
    keys: { name: string; expiration?: number }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

/** A prepared D1 statement (Cloudflare's `D1PreparedStatement`, structurally). */
interface D1PreparedLike {
  /** Binds parameters. */
  bind: (...values: string[]) => D1PreparedLike;
}

/** One statement's result from `DB.batch()`. */
interface D1ResultLike {
  /** The rows. */
  results: Record<string, D1Value>[];
  /** Whether it succeeded. */
  success: boolean;
  /** D1's statistics. */
  meta: Record<string, JsonValue>;
}

/** The D1 binding methods the Worker calls (Cloudflare's `D1Database`, structurally). */
interface D1Binding {
  /** Prepares one statement. */
  prepare: (sql: string) => D1PreparedLike;
  /** Runs statements as one transaction. */
  batch: (statements: D1PreparedLike[]) => Promise<D1ResultLike[]>;
}

/** The Worker's environment: the secret, and the bindings by name. */
export interface BunCacheWorkerEnv {
  /** The bearer secret the drivers send as `apiToken` (`wrangler secret put BUN_CACHE_PROXY_TOKEN`). */
  BUN_CACHE_PROXY_TOKEN?: string;
  /** The KV and D1 bindings, by binding name (and any other variable or binding the Worker has, which it never answers with). */
  [binding: string]: object | string | undefined;
}

/** The REST API's error envelope. */
function failure(status: number, code: number, message: string): Response {
  return Response.json(
    { success: false, errors: [{ code, message }], messages: [], result: null },
    {
      status,
      headers: status === 429 ? { "retry-after": "1" } : undefined,
    },
  );
}

/** The REST API's success envelope. */
function success<TResult>(
  result: TResult,
  extra: Record<string, JsonValue> = {},
): Response {
  return Response.json({
    success: true,
    errors: [],
    messages: [],
    result,
    ...extra,
  });
}

/** Compares two strings in time independent of where they differ. */
function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let index = 0; index < b.length; index++) {
    diff |= (a[index] ?? 0) ^ b[index];
  }
  return diff === 0;
}

/** Whether a value is a KV binding. */
function isKv(value: unknown): value is KvBinding {
  return (
    typeof value === "object" &&
    value !== null &&
    "get" in value &&
    typeof value.get === "function" &&
    "put" in value &&
    typeof value.put === "function" &&
    "list" in value &&
    typeof value.list === "function" &&
    // Not a D1 database, and not an R2 bucket (which has get/put/list too).
    !("prepare" in value && typeof value.prepare === "function") &&
    !("head" in value && typeof value.head === "function")
  );
}

/** Whether a value is a D1 binding. */
function isD1(value: unknown): value is D1Binding {
  return (
    typeof value === "object" &&
    value !== null &&
    "prepare" in value &&
    typeof value.prepare === "function" &&
    "batch" in value &&
    typeof value.batch === "function"
  );
}

/** A binding error as the REST API would answer it: KV's own status (`KV PUT failed: 429 …`) when it names one, else 400. */
function bindingFailure<TError>(error: TError, code: number): Response {
  const message = error instanceof Error ? error.message : String(error);
  const status = /\b(4\d\d)\b/.exec(message)?.[1];
  return failure(status === undefined ? 400 : Number(status), code, message);
}

/** The REST API's expiry fields as the binding's put options (`expiration_ttl` wins, as documented). */
function expiry(
  expiration: ExpiryField,
  expirationTtl: ExpiryField,
): { expiration?: number; expirationTtl?: number } {
  if (
    expirationTtl !== undefined &&
    expirationTtl !== null &&
    expirationTtl !== ""
  ) {
    return { expirationTtl: Number(expirationTtl) };
  }
  if (expiration !== undefined && expiration !== null && expiration !== "") {
    return { expiration: Number(expiration) };
  }
  return {};
}

/** An expiry the REST API takes: a number, or a query parameter's text; absent as `null` or `undefined`. */
type ExpiryField = number | string | null | undefined;

/** One pair of a bulk write. */
interface BulkPair {
  /** The key. */
  key: string;
  /** The value: text, or base64 with `base64`. */
  value: string;
  /** Whether `value` is base64. */
  base64?: boolean;
  /** The hard expiry, epoch seconds. */
  expiration?: ExpiryField;
  /** The time to live, seconds (wins over `expiration`). */
  expiration_ttl?: ExpiryField;
}

/** Whether `value` is an expiry field. */
function isExpiryField(value: unknown): value is ExpiryField {
  return (
    value === undefined ||
    value === null ||
    typeof value === "number" ||
    typeof value === "string"
  );
}

/**
 * Whether `value`, parsed JSON, is an array: then its elements are JSON
 * values too (`Array.isArray` alone would type them `any`).
 */
function isJsonArray(value: unknown): value is readonly JsonValue[] {
  return Array.isArray(value);
}

/** A bulk write's body, or `undefined` when it is not an array of at most 10,000 `{ key, value }` pairs. */
function readBulkPairs(body: unknown): BulkPair[] | undefined {
  if (!isJsonArray(body) || body.length > 10_000) {
    return undefined;
  }
  const pairs: BulkPair[] = [];
  for (const item of body) {
    if (
      typeof item !== "object" ||
      item === null ||
      !("key" in item) ||
      typeof item.key !== "string" ||
      !("value" in item) ||
      typeof item.value !== "string"
    ) {
      return undefined;
    }
    const expiration = "expiration" in item ? item.expiration : undefined;
    const ttl = "expiration_ttl" in item ? item.expiration_ttl : undefined;
    if (!isExpiryField(expiration) || !isExpiryField(ttl)) {
      return undefined;
    }
    pairs.push({
      key: item.key,
      value: item.value,
      base64: "base64" in item && item.base64 === true,
      expiration,
      expiration_ttl: ttl,
    });
  }
  return pairs;
}

/** An array of strings, or `undefined` when `value` is not one. */
function readStrings(value: unknown): string[] | undefined {
  if (!isJsonArray(value)) {
    return undefined;
  }
  const strings: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      return undefined;
    }
    strings.push(item);
  }
  return strings;
}

/** A bulk read's body: its keys (`undefined` when they are not strings) and its type. */
function readBulkGet(body: unknown): {
  keys: string[] | undefined;
  type: "json" | "text";
} {
  if (typeof body !== "object" || body === null) {
    return { keys: undefined, type: "text" };
  }
  return {
    keys: "keys" in body ? readStrings(body.keys) : undefined,
    type: "type" in body && body.type === "json" ? "json" : "text",
  };
}

/** One D1 query. */
interface D1Query {
  /** The statement. */
  sql: string;
  /** Its parameters. */
  params: string[];
}

/**
 * A D1 request's queries, a `batch` of them or the body itself as one, or
 * the refusal's message: each needs `sql`, a string, and its `params`, when
 * given, are an array of strings.
 */
function readD1Queries(body: unknown): D1Query[] | string {
  const batch =
    typeof body === "object" &&
    body !== null &&
    "batch" in body &&
    isJsonArray(body.batch)
      ? body.batch
      : [body];
  const queries: D1Query[] = [];
  for (const query of batch) {
    const sql =
      typeof query === "object" && query !== null && "sql" in query
        ? query.sql
        : undefined;
    if (typeof sql !== "string") {
      return "each query needs sql, a string";
    }
    const given =
      typeof query === "object" && query !== null && "params" in query
        ? query.params
        : undefined;
    const params = given === undefined ? [] : readStrings(given);
    if (params === undefined) {
      return "params must be an array of strings";
    }
    queries.push({ sql, params });
  }
  return queries;
}

/** Base64 to bytes, with web APIs only. */
function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    out[index] = binary.charCodeAt(index);
  }
  return out;
}

/** The KV routes, after `/storage/kv/namespaces/<binding>`. */
async function kv(
  request: Request,
  store: KvBinding,
  rest: string[],
  url: URL,
): Promise<Response> {
  const [first, second] = rest;
  if (first === "values" && rest.length === 2 && second !== undefined) {
    const key = decodeURIComponent(second);
    if (request.method === "GET") {
      const value = await store.get(key, { type: "arrayBuffer" });
      return value === null
        ? failure(404, 10009, "get: 'key not found'")
        : new Response(value, {
            headers: { "content-type": "application/octet-stream" },
          });
    }
    if (request.method === "PUT") {
      try {
        await store.put(
          key,
          await request.arrayBuffer(),
          expiry(
            url.searchParams.get("expiration"),
            url.searchParams.get("expiration_ttl"),
          ),
        );
      } catch (error) {
        return bindingFailure(error, 10001);
      }
      return success({});
    }
    if (request.method === "DELETE") {
      await store.delete(key);
      return success({});
    }
  }
  if (first === "keys" && rest.length === 1 && request.method === "GET") {
    const limit = url.searchParams.get("limit");
    try {
      const listed = await store.list({
        prefix: url.searchParams.get("prefix") ?? undefined,
        cursor: url.searchParams.get("cursor") ?? undefined,
        limit: limit === null ? undefined : Number(limit),
      });
      return success(
        listed.keys.map((each) => ({
          name: each.name,
          expiration: each.expiration,
        })),
        {
          result_info: {
            count: listed.keys.length,
            cursor: listed.list_complete ? "" : (listed.cursor ?? ""),
          },
        },
      );
    } catch (error) {
      return bindingFailure(error, 10001);
    }
  }
  if (first === "bulk" && rest.length === 1 && request.method === "PUT") {
    const pairs = readBulkPairs(await request.json());
    if (pairs === undefined) {
      return failure(
        400,
        10001,
        "bulk write: an array of at most 10,000 pairs",
      );
    }
    const unsuccessful: string[] = [];
    let count = 0;
    for (const pair of pairs) {
      try {
        await store.put(
          pair.key,
          pair.base64 === true ? fromBase64(pair.value) : pair.value,
          expiry(pair.expiration, pair.expiration_ttl),
        );
        count++;
      } catch {
        unsuccessful.push(pair.key);
      }
    }
    return success({
      successful_key_count: count,
      unsuccessful_keys: unsuccessful,
    });
  }
  if (
    first === "bulk" &&
    second === "get" &&
    rest.length === 2 &&
    request.method === "POST"
  ) {
    const { keys, type } = readBulkGet(await request.json());
    if (keys === undefined) {
      return failure(400, 10001, "bulk get: keys must be an array of strings");
    }
    try {
      const got = await store.get(keys, { type });
      const values: Record<string, JsonValue> = {};
      for (const key of keys) {
        values[key] = got.get(key) ?? null;
      }
      return success({ values });
    } catch (error) {
      return bindingFailure(error, 10001);
    }
  }
  if (
    first === "bulk" &&
    second === "delete" &&
    rest.length === 2 &&
    request.method === "POST"
  ) {
    const keys = readStrings(await request.json());
    if (keys === undefined || keys.length > 10_000) {
      return failure(
        400,
        10001,
        "bulk delete: an array of at most 10,000 keys",
      );
    }
    for (const key of keys) {
      await store.delete(key);
    }
    return success({
      successful_key_count: keys.length,
      unsuccessful_keys: [],
    });
  }
  return failure(404, 10000, `no such KV route: ${request.method}`);
}

/** The D1 routes, after `/d1/database/<binding>`. */
async function d1(
  request: Request,
  db: D1Binding,
  rest: string[],
): Promise<Response> {
  const [route] = rest;
  if (
    rest.length !== 1 ||
    (route !== "query" && route !== "raw") ||
    request.method !== "POST"
  ) {
    return failure(404, 7500, `no such D1 route: ${request.method}`);
  }
  const queries = readD1Queries(await request.json());
  if (typeof queries === "string") {
    return failure(400, 7400, queries);
  }
  let results: D1ResultLike[];
  try {
    results = await db.batch(
      queries.map((query) => {
        const statement = db.prepare(query.sql);
        return query.params.length > 0
          ? statement.bind(...query.params)
          : statement;
      }),
    );
  } catch (error) {
    return failure(
      400,
      7500,
      error instanceof Error ? error.message : String(error),
    );
  }
  return success(
    results.map((result) => {
      if (route === "query") {
        return {
          results: result.results,
          success: result.success,
          meta: result.meta,
        };
      }
      const columns =
        result.results.length > 0 ? Object.keys(result.results[0]) : [];
      return {
        results: {
          columns,
          rows: result.results.map((row) =>
            columns.map((column) => row[column]),
          ),
        },
        success: result.success,
        meta: result.meta,
      };
    }),
  );
}

/** Routes one request. */
async function handle(
  request: Request,
  env: BunCacheWorkerEnv,
): Promise<Response> {
  const secret = env.BUN_CACHE_PROXY_TOKEN;
  if (typeof secret !== "string" || secret === "") {
    return failure(
      500,
      10000,
      "the @bunnery/cache Worker has no BUN_CACHE_PROXY_TOKEN secret, so it refuses every request",
    );
  }
  const given = /^Bearer (.+)$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (given === undefined || !sameSecret(given, secret)) {
    return failure(401, 10000, "Authentication error");
  }
  const url = new URL(request.url);
  let parts = url.pathname.split("/").filter((part) => part !== "");
  // The REST API's prefix, when a client sends it: /client/v4/accounts/<id>
  // (or /accounts/<id>). Only at the front: a key may be named "accounts".
  if (parts[0] === "client" && parts[1] === "v4" && parts[2] === "accounts") {
    parts = parts.slice(4);
  } else if (parts[0] === "accounts") {
    parts = parts.slice(2);
  }
  if (
    parts[0] === "storage" &&
    parts[1] === "kv" &&
    parts[2] === "namespaces"
  ) {
    const name = decodeURIComponent(parts[3] ?? "");
    const store = env[name];
    if (name === "" || !isKv(store)) {
      return failure(
        404,
        10013,
        `no KV namespace bound as ${JSON.stringify(name)}`,
      );
    }
    return await kv(request, store, parts.slice(4), url);
  }
  if (parts[0] === "d1" && parts[1] === "database") {
    const name = decodeURIComponent(parts[2] ?? "");
    const db = env[name];
    if (name === "" || !isD1(db)) {
      return failure(
        404,
        7404,
        `no D1 database bound as ${JSON.stringify(name)}`,
      );
    }
    return await d1(request, db, parts.slice(3));
  }
  return failure(404, 10000, "no such route");
}

/** The Worker: `export { default } from "@bunnery/cache/cloudflare-worker"`. */
const worker = {
  /** Answers one request (see the module header). */
  async fetch(request: Request, env: BunCacheWorkerEnv): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (error) {
      return failure(
        400,
        10001,
        error instanceof Error ? error.message : String(error),
      );
    }
  },
};

export default worker;
