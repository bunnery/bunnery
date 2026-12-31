import type { RuntimeAdapterOptions } from "../index";
import { defineRuntimeAdapter, RUNTIME_ADAPTER_API } from "../index";

/**
 * The Cloudflare Workers adapter: a module Worker's `fetch(request, env,
 * ctx)`. Options may be read from `env` one by one (`secret: (env) =>
 * env.BUN_JOBS_SECRET`), or all at once as a function of it; `env` is the
 * same object for every request an isolate serves, so the executor is built
 * once per isolate.
 */

/** What a Worker's `fetch` gets as its third argument: the part this adapter uses. */
export interface CloudflareExecutionContext {
  /** Keeps the isolate alive until `promise` settles, after the response. */
  waitUntil: <T>(promise: Promise<T>) => void;
}

/** What `createCloudflareHandler` returns: a module Worker's default export. */
export interface CloudflareWorker<TEnv> {
  /** The Worker's fetch handler. */
  fetch: (
    request: Request,
    env: TEnv,
    ctx: CloudflareExecutionContext,
  ) => Promise<Response>;
}

/** The adapter, as `defineRuntimeAdapter` made it. */
function cloudflareAdapter<TEnv>() {
  return defineRuntimeAdapter<
    [request: Request, env: TEnv, ctx: CloudflareExecutionContext],
    Response,
    TEnv
  >({
    name: "@bunnery/jobs/adapters/cloudflare",
    version: "0.1.0",
    apiVersion: RUNTIME_ADAPTER_API,
    toRequest: (request) => request,
    fromResponse: (response) => response,
    env: (_request, env) => env,
    waitUntil: (promise, _request, _env, ctx) => ctx.waitUntil(promise),
  });
}

/**
 * Makes a module Worker that runs the executor.
 *
 * ```ts
 * export default createCloudflareHandler<Env>({
 *   secret: (env) => env.BUN_JOBS_SECRET,
 *   handlers: { "resize-image": async (job) => resize(job.data) },
 * });
 * ```
 */
export function createCloudflareHandler<
  TEnv = Readonly<Record<string, string | undefined>>,
>(options: RuntimeAdapterOptions<TEnv>): CloudflareWorker<TEnv> {
  return { fetch: cloudflareAdapter<TEnv>()(options) };
}
