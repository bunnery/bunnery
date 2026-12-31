import type { RuntimeAdapterFieldOptions } from "../index";
import { defineRuntimeAdapter, RUNTIME_ADAPTER_API } from "../index";

/**
 * The generic HTTP adapter: for any host whose handler takes a standard
 * `Request` and returns a `Response` (Bun, Deno, Node's `fetch`-style
 * servers, a framework's route handler), with the handshake naming this
 * adapter as its runtime.
 */

/** This adapter's name, reported as the handshake's `runtime`. */
const NAME = "@bunnery/jobs/adapters/http";

/** The adapter, as `defineRuntimeAdapter` made it. */
const httpAdapter = defineRuntimeAdapter<
  [request: Request],
  Response,
  undefined
>({
  name: NAME,
  version: "0.1.0",
  apiVersion: RUNTIME_ADAPTER_API,
  toRequest: (request) => request,
  fromResponse: (response) => response,
});

/**
 * Makes a `(request) => Promise<Response>` handler that runs the executor:
 * mount it where nothing reads the body first.
 *
 * ```ts
 * Bun.serve({ port: 8080, fetch: createHttpHandler({ secret, handlers }) });
 * ```
 */
export function createHttpHandler(
  options: RuntimeAdapterFieldOptions<undefined>,
): (request: Request) => Promise<Response> {
  return httpAdapter(options);
}
