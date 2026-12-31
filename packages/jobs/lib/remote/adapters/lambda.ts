import type { RuntimeAdapterFieldOptions } from "../index";
import { defineRuntimeAdapter, RUNTIME_ADAPTER_API } from "../index";
import { fromBase64, toBase64 } from "./shared/base64";

/**
 * The AWS Lambda adapter, for a function behind a Function URL or an API
 * Gateway HTTP API: the payload format 2.0 event in, its result out. The
 * body reaches the executor as the bytes that were sent: base64-decoded when
 * the event says so, UTF-8 otherwise.
 */

/** The part of a payload format 2.0 event this adapter reads. */
export interface LambdaHttpEvent {
  /** `"2.0"`. */
  readonly version?: string;
  /** The path, undecoded. */
  readonly rawPath: string;
  /** The query string without its `?`, undecoded. */
  readonly rawQueryString?: string;
  /** The headers, names in lower case, repeated values joined with commas. */
  readonly headers?: Readonly<Record<string, string | undefined>>;
  /** The `cookie` header's values, which format 2.0 moves out of `headers`. */
  readonly cookies?: readonly string[];
  /** The body: text, or base64 when `isBase64Encoded`. */
  readonly body?: string;
  /** Whether `body` is base64. */
  readonly isBase64Encoded?: boolean;
  /** Where the request was sent and how. */
  readonly requestContext: {
    /** The host the client named. */
    readonly domainName?: string;
    /** The method. */
    readonly http: { readonly method: string };
  };
}

/** What the function returns: a payload format 2.0 result. */
export interface LambdaHttpResult {
  /** The status. */
  statusCode: number;
  /** The headers, `set-cookie` aside. */
  headers: Record<string, string>;
  /** The `set-cookie` values. */
  cookies?: string[];
  /** The body, base64. */
  body: string;
  /** Always `true`: the body is passed on as bytes. */
  isBase64Encoded: true;
}

/** The longest one invocation runs, on any trigger: 15 minutes. */
const LAMBDA_MAX_DURATION_MS = 900_000;
/** A synchronous invocation's payload ceiling: 6 MB, which base64 makes 4.5 MB of body bytes. */
const LAMBDA_MAX_BODY_BYTES = 4_718_592;

/** The adapter, as `defineRuntimeAdapter` made it. */
const lambdaAdapter = defineRuntimeAdapter<
  [event: LambdaHttpEvent],
  LambdaHttpResult,
  undefined
>({
  name: "@bunnery/jobs/adapters/lambda",
  version: "0.1.0",
  apiVersion: RUNTIME_ADAPTER_API,
  maxDurationMs: LAMBDA_MAX_DURATION_MS,
  maxBodyBytes: LAMBDA_MAX_BODY_BYTES,
  // A function URL in its default mode, and an HTTP API, hand the client
  // the response only once it is whole.
  streaming: false,
  toRequest: (event) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(event.headers ?? {})) {
      if (value !== undefined) {
        headers.set(name, value);
      }
    }
    if (event.cookies !== undefined && event.cookies.length > 0) {
      headers.set("cookie", event.cookies.join("; "));
    }
    const host =
      event.requestContext.domainName ??
      headers.get("host") ??
      "lambda.invalid";
    const query =
      event.rawQueryString === undefined || event.rawQueryString === ""
        ? ""
        : `?${event.rawQueryString}`;
    const method = event.requestContext.http.method;
    const body =
      event.body === undefined || method === "GET" || method === "HEAD"
        ? undefined
        : event.isBase64Encoded === true
          ? fromBase64(event.body)
          : event.body;
    return new Request(`https://${host}${event.rawPath}${query}`, {
      method,
      headers,
      body,
    });
  },
  fromResponse: async (response) => {
    const headers: Record<string, string> = {};
    for (const [name, value] of response.headers) {
      if (name !== "set-cookie") {
        headers[name] = value;
      }
    }
    const cookies = response.headers.getSetCookie();
    return {
      statusCode: response.status,
      headers,
      ...(cookies.length > 0 ? { cookies } : {}),
      body: toBase64(new Uint8Array(await response.arrayBuffer())),
      isBase64Encoded: true,
    };
  },
});

/**
 * Makes a Lambda handler that runs the executor. A buffered Lambda
 * response cannot stream, so its handshake advertises no progress stream:
 * a worker reaching it uses the `http` binding, and an invoke asking for a
 * stream is answered whole.
 *
 * ```ts
 * export const handler = createLambdaHandler({
 *   secret: process.env.BUN_JOBS_SECRET!,
 *   maxDurationMs: 14 * 60_000,
 *   handlers: { "monthly-report": async (job) => buildReport(job.data) },
 * });
 * ```
 */
export function createLambdaHandler(
  options: RuntimeAdapterFieldOptions<undefined>,
): (event: LambdaHttpEvent) => Promise<LambdaHttpResult> {
  return lambdaAdapter(options);
}
