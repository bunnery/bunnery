import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { ApiClient } from "./client";
import { ApiError } from "./errors";

/**
 * A spec document as JSON. The package's `OpenApiDocument`/`AsyncApiDocument`
 * types live in its root entry, which the browser project does not compile;
 * each viewer narrows the parts it renders with its own types.
 */
export type SpecDocument = JsonObject;

/**
 * The API's own spec documents, as the docs screens read them.
 *
 * `/meta.docs` (and `JobsUiConfig.docs`) give FULL paths, which include the API's
 * `basePath`, while the client prefixes every request with `apiBase`. So the
 * path is made relative to `apiBase`'s path before it is requested: this keeps
 * the CSRF, credentials and error handling of every other API read.
 */

/** The path of a full docs path relative to `apiBase` (`"/jobs-api/openapi.json"` → `"/openapi.json"`). */
export function docsPath(apiBase: string, fullPath: string): string {
  const basePath = /^https?:\/\//.test(apiBase)
    ? new URL(apiBase).pathname
    : apiBase;
  const base = basePath.replace(/\/+$/, "");
  return base !== "" && fullPath.startsWith(`${base}/`)
    ? fullPath.slice(base.length)
    : fullPath;
}

/** Query keys of the spec documents, under `["docs"]`. */
export const docsKeys = {
  /** Every docs read. */
  all: ["docs"] as const,
  /** The OpenAPI 3.1 document at a path. */
  openapi: (path: string) => ["docs", "openapi", path] as const,
  /** The AsyncAPI 3.0 document at a path. */
  asyncapi: (path: string) => ["docs", "asyncapi", path] as const,
} satisfies Record<
  string,
  readonly string[] | ((path: string) => readonly string[])
>;

/**
 * A spec document read back: a JSON object, or an `UNEXPECTED_RESPONSE`
 * `ApiError` for anything else (an empty body, an array), so the screen
 * shows its error state.
 */
function readSpecDocument(
  value: JsonValue | undefined,
  path: string,
): SpecDocument {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value;
  }
  throw new ApiError({
    kind: "parse",
    status: 200,
    code: "UNEXPECTED_RESPONSE",
    title: "The API answered an unexpected response",
    detail: "Expected a JSON document.",
    instance: path,
  });
}

/** `GET <docs.openapi>`: the API's OpenAPI 3.1 document. */
export function getOpenApiDocument(
  api: ApiClient,
  fullPath: string,
  signal?: AbortSignal,
): Promise<SpecDocument> {
  const path = docsPath(api.base, fullPath);
  return api
    .request("GET", path, { signal })
    .then((value) => readSpecDocument(value, path));
}

/** `GET <docs.asyncapi>`: the API's AsyncAPI 3.0 document. */
export function getAsyncApiDocument(
  api: ApiClient,
  fullPath: string,
  signal?: AbortSignal,
): Promise<SpecDocument> {
  const path = docsPath(api.base, fullPath);
  return api
    .request("GET", path, { signal })
    .then((value) => readSpecDocument(value, path));
}
