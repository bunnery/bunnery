/**
 * The runtime adapters against each platform's own published types, not
 * against our description of them: the handler each adapter returns is
 * assigned where the platform's types take a handler, and the platform's
 * request and response types are assigned to and from ours. Checked by
 * `bun --check` (`bun scripts/typecheck.ts` lists this project); nothing
 * here runs.
 *
 * Cloudflare's types come from `@cloudflare/workers-types`' importable
 * entry, so its globals never meet Bun's. That entry's `Request` is
 * Cloudflare's own class, which a Bun-typed program cannot pass where the
 * adapter takes the global `Request`, so the fetch handler is checked by its
 * other two parameters here; a Worker's own program, with workers-types as
 * its globals, has one `Request`.
 */
import type { ExecutionContext } from "@cloudflare/workers-types";
import type {
  HttpHandler,
  HttpRequest,
  HttpResponseInit,
} from "@azure/functions";
import type {
  APIGatewayProxyEvent,
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
  Handler,
  LambdaFunctionURLEvent,
  LambdaFunctionURLResult,
} from "aws-lambda";
import type {
  AzureHttpRequest,
  AzureHttpResponseInit,
} from "../../lib/remote/adapters/azure";
import type { CloudflareExecutionContext } from "../../lib/remote/adapters/cloudflare";
import type {
  LambdaHttpEvent,
  LambdaHttpResult,
} from "../../lib/remote/adapters/lambda";
import { createAzureHandler } from "../../lib/remote/adapters/azure";
import { createCloudflareHandler } from "../../lib/remote/adapters/cloudflare";
import { createLambdaHandler } from "../../lib/remote/adapters/lambda";

/** A placeholder secret: nothing here runs. */
const secret = "adapter-types-placeholder-secret-0001";
/** One handler, for every adapter. */
const handlers = { echo: (job: { data: unknown }) => job.data };

// ── Cloudflare ────────────────────────────────────────────────────────────

/** A Worker's bindings, as an app declares them. */
interface Env {
  /** The executor's secret, a Worker secret. */
  readonly BUN_JOBS_SECRET: string;
}

export const worker = createCloudflareHandler<Env>({
  secret: (env) => env.BUN_JOBS_SECRET,
  handlers,
});
// The context workerd passes is the one the adapter takes.
export const context = (ctx: ExecutionContext): CloudflareExecutionContext =>
  ctx;
export const serve = async (
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> => await worker.fetch(request, env, ctx);
/** An app's bindings that lack the secret the adapter reads. */
const otherEnv: { OTHER: string } = { OTHER: "x" };
export const wrongEnv = async (request: Request, ctx: ExecutionContext) =>
  // @ts-expect-error the adapter reads its secret from Env, which must declare it
  await worker.fetch(request, otherEnv, ctx);

// ── AWS Lambda ────────────────────────────────────────────────────────────

export const lambda = createLambdaHandler({ secret, handlers });
// A Function URL's handler, and an HTTP API's (payload format 2.0).
export const functionUrl: Handler<
  LambdaFunctionURLEvent,
  LambdaFunctionURLResult
> = lambda;
export const httpApi: Handler<
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2
> = lambda;
// What AWS sends is what the adapter reads, and what it answers AWS takes.
export const event = (input: APIGatewayProxyEventV2): LambdaHttpEvent => input;
export const result = (
  output: LambdaHttpResult,
): APIGatewayProxyStructuredResultV2 => output;
// @ts-expect-error a REST API's payload format 1.0 event is not what the adapter reads
export const restApi: Handler<
  APIGatewayProxyEvent,
  APIGatewayProxyStructuredResultV2
> = lambda;

// ── Azure Functions ───────────────────────────────────────────────────────

export const azure = createAzureHandler({ secret, handlers });
// What `app.http("jobs", { handler })` takes.
export const trigger: HttpHandler = azure;
export const request = (input: HttpRequest): AzureHttpRequest => input;
export const response = (output: AzureHttpResponseInit): HttpResponseInit =>
  output;
