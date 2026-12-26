import type { RuntimeAdapterFieldOptions } from "../index";
import { defineRuntimeAdapter, RUNTIME_ADAPTER_API } from "../index";

/**
 * The Azure Functions adapter, for an HTTP trigger in the Node.js v4
 * programming model: the trigger's `HttpRequest` in, an `HttpResponseInit`
 * out. It imports nothing from `@azure/functions`; the app registers the
 * handler itself with `app.http()`, so the adapter adds no dependency.
 */

/** The part of a v4 `HttpRequest` this adapter reads. */
export interface AzureHttpRequest {
  /** The method. */
  readonly method: string;
  /** The full URL the client asked for. */
  readonly url: string;
  /** The headers. */
  readonly headers: Iterable<[string, string]>;
  /** The body's bytes, read once. */
  arrayBuffer: () => Promise<ArrayBuffer>;
}

/** What the handler returns: the part of a v4 `HttpResponseInit` it sets. */
export interface AzureHttpResponseInit {
  /** The status. */
  status: number;
  /** The headers, as pairs, so repeated ones survive. */
  headers: [string, string][];
  /**
   * The body: the whole of it as bytes, or the stream itself when the
   * handler was made with `streaming: true`.
   */
  body: Uint8Array | ReadableStream<Uint8Array>;
}

/** `createAzureHandler`'s options. */
export type AzureAdapterOptions = RuntimeAdapterFieldOptions<undefined> & {
  /**
   * Whether the app streams HTTP responses (`app.setup({ enableHttpStream:
   * true })`). Defaults to `false`: the response is sent once it is whole,
   * so the handshake advertises no progress stream and a worker reaching it
   * uses the `http` binding. Set it only together with `enableHttpStream`;
   * without that, Azure buffers the stream and no progress arrives during an
   * attempt.
   */
  streaming?: boolean;
};

/**
 * The longest one attempt is allowed here: Azure's front end ends an HTTP
 * trigger's request after 230 seconds whatever the function's own timeout,
 * less a margin for the answer to get back.
 */
const AZURE_MAX_DURATION_MS = 225_000;

/** Methods whose request carries no body. */
const BODILESS = new Set(["GET", "HEAD"]);

/** The adapter, for one value of `streaming`. */
function azureAdapter(streaming: boolean) {
  return defineRuntimeAdapter<
    [request: AzureHttpRequest, context?: unknown],
    AzureHttpResponseInit,
    undefined
  >({
    name: "@bunnery/jobs/adapters/azure",
    version: "0.1.0",
    apiVersion: RUNTIME_ADAPTER_API,
    maxDurationMs: AZURE_MAX_DURATION_MS,
    // No body ceiling: Azure's own (100 MB) is far above what a job should
    // carry, so the executor's default (1 MiB) applies unless the app sets
    // `maxBodyBytes`.
    streaming,
    toRequest: async (request) => {
      const method = request.method.toUpperCase();
      const headers = new Headers();
      for (const [name, value] of request.headers) {
        headers.append(name, value);
      }
      return new Request(request.url, {
        method,
        headers,
        body: BODILESS.has(method)
          ? undefined
          : new Uint8Array(await request.arrayBuffer()),
      });
    },
    fromResponse: async (response) => {
      const headers: [string, string][] = [];
      for (const [name, value] of response.headers) {
        if (name !== "set-cookie") {
          headers.push([name, value]);
        }
      }
      for (const cookie of response.headers.getSetCookie()) {
        headers.push(["set-cookie", cookie]);
      }
      return {
        status: response.status,
        headers,
        body:
          streaming && response.body !== null
            ? response.body
            : new Uint8Array(await response.arrayBuffer()),
      };
    },
  });
}

/**
 * Makes an Azure Functions HTTP trigger handler that runs the executor.
 * Register it for `GET` and `POST`, with anonymous auth, since every request
 * is signed:
 *
 * ```ts
 * import { app } from "@azure/functions";
 * import { createAzureHandler } from "@bunnery/jobs/adapters/azure";
 *
 * app.http("jobs", {
 *   methods: ["GET", "POST"],
 *   authLevel: "anonymous",
 *   handler: createAzureHandler({
 *     secret: process.env.BUN_JOBS_SECRET!,
 *     handlers: { thumbnail: async (job) => makeThumbnail(job.data) },
 *   }),
 * });
 * ```
 *
 * Its handshake advertises at most 225 seconds per attempt, because Azure's
 * front end ends an HTTP request at 230 seconds.
 */
export function createAzureHandler(
  options: AzureAdapterOptions,
): (
  request: AzureHttpRequest,
  context?: unknown,
) => Promise<AzureHttpResponseInit> {
  const { streaming = false, ...rest } = options;
  return azureAdapter(streaming)(rest);
}
