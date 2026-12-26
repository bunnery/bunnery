import type { AwsCredentials } from "../../../lib/provider/auth/index";
import type { FakeExecutePlatform } from "../../../lib/provider/testing/index";
import type {
  LambdaHttpEvent,
  LambdaHttpResult,
} from "../../../lib/remote/adapters/lambda";
import { signAwsRequest } from "../../../lib/provider/auth/index";
import { fakeExecutePlatform } from "../../../lib/provider/testing/index";

/**
 * Fakes of Lambda's synchronous `Invoke` (`X-Amz-Invocation-Type:
 * RequestResponse`), for `lambdaExecute`: each checks the SigV4 signature
 * for service `lambda`, the function's name and the invocation type, and
 * renders a failure as Lambda does (its status, `x-amzn-ErrorType`, a JSON
 * body). They follow AWS's documentation, not a live call.
 */

/** The credentials the fakes accept. Test values, not a key. */
export const INVOKE_CREDENTIALS: AwsCredentials = {
  accessKeyId: "AKIDFAKEINVOKE",
  secretAccessKey: "fake-invoke-secret-not-a-real-key",
};

/** The region they sign for. */
export const INVOKE_REGION = "eu-west-1";

/** The function they know. */
export const INVOKE_FUNCTION = "jobs-executor";

/** The path of the function's invocations. */
const INVOKE_PATH = `/2015-03-31/functions/${INVOKE_FUNCTION}/invocations`;

/** A Lambda error answer. */
export function lambdaError(status: number, type: string): Response {
  return Response.json(
    { Type: "User", message: `fake Lambda: ${type}` },
    { status, headers: { "x-amzn-errortype": type } },
  );
}

/** `x-amz-date`'s `YYYYMMDDTHHMMSSZ` as epoch ms. */
function amzTime(value: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  return m === null
    ? Number.NaN
    : Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
}

/** Whether the request carries a valid `lambda` signature for the fake's credentials. */
async function signedRightly(request: Request, body: string): Promise<boolean> {
  const authorization = request.headers.get("authorization") ?? "";
  const signed = /SignedHeaders=([^,]+)/.exec(authorization)?.[1]?.split(";");
  const when = amzTime(request.headers.get("x-amz-date") ?? "");
  if (signed === undefined || Number.isNaN(when)) return false;
  const headers = new Headers();
  for (const name of signed) {
    if (name === "x-amz-date") continue;
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const again = await signAwsRequest(
    new Request(request.url, {
      method: request.method,
      headers,
      ...(body === "" ? {} : { body }),
    }),
    {
      credentials: INVOKE_CREDENTIALS,
      region: INVOKE_REGION,
      service: "lambda",
      now: when,
    },
  );
  return again.headers.get("authorization") === authorization;
}

/** One invocation a fake received. */
export interface InvokeRecord {
  /** The `Qualifier` query parameter, or `null`. */
  readonly qualifier: string | null;
  /** `X-Amz-Invocation-Type`. */
  readonly invocationType: string | null;
  /** The event, parsed. */
  readonly event: LambdaHttpEvent;
}

/**
 * Lambda's checks on an `Invoke`: the signature, the path and the invocation
 * type. Answers the refusal, or the parsed event.
 */
async function admitted(
  request: Request,
  invocations: InvokeRecord[],
): Promise<Response | LambdaHttpEvent> {
  const text = await request.text();
  if (!(await signedRightly(request, text))) {
    return lambdaError(403, "InvalidSignatureException");
  }
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== INVOKE_PATH) {
    return lambdaError(404, "ResourceNotFoundException");
  }
  const event = JSON.parse(text) as LambdaHttpEvent;
  invocations.push({
    qualifier: url.searchParams.get("Qualifier"),
    invocationType: request.headers.get("x-amz-invocation-type"),
    event,
  });
  if (request.headers.get("x-amz-invocation-type") !== "RequestResponse") {
    return lambdaError(400, "InvalidRequestContentException");
  }
  return event;
}

/** The request a Function URL would have built from the event. */
export function requestOf(event: LambdaHttpEvent): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(name, value);
  }
  if (event.cookies !== undefined) {
    headers.set("cookie", event.cookies.join("; "));
  }
  const query = event.rawQueryString ? `?${event.rawQueryString}` : "";
  const body =
    event.body === undefined
      ? undefined
      : event.isBase64Encoded === true
        ? Uint8Array.fromBase64(event.body)
        : new TextEncoder().encode(event.body);
  return new Request(
    `https://${event.requestContext.domainName ?? "lambda.invalid"}${event.rawPath}${query}`,
    {
      method: event.requestContext.http.method,
      headers,
      ...(body === undefined ? {} : { body }),
    },
  );
}

/**
 * The execute kit's platform as Lambda's `Invoke`: the event unpacked into
 * the request the kit's executor gets, its answer packed into a payload
 * format 2.0 result, Lambda's own failures rendered as Lambda renders them.
 */
export function invokeKitPlatform(): FakeExecutePlatform & {
  invocations: InvokeRecord[];
} {
  const invocations: InvokeRecord[] = [];
  const platform = fakeExecutePlatform({
    limits: { maxDurationMs: 900_000, maxMessageBytes: 4_706_304 },
    unwrap: async (incoming) => {
      const event = await admitted(incoming, invocations);
      // The kit signs and addresses every invoke right: a refusal here is
      // the provider's bug, and fails the check that sent it.
      const refusal = event instanceof Response ? event : undefined;
      if (refusal !== undefined) {
        throw new Error(
          `the fake refused the invoke: ${refusal.status} ${refusal.headers.get("x-amzn-errortype")}`,
        );
      }
      return requestOf(event as LambdaHttpEvent);
    },
    wrap: async (response) => {
      const result: LambdaHttpResult = {
        statusCode: response.status,
        headers: Object.fromEntries(
          [...response.headers].filter(([name]) => name !== "set-cookie"),
        ),
        body: new Uint8Array(await response.arrayBuffer()).toBase64(),
        isBase64Encoded: true,
      };
      return Response.json(result);
    },
    faults: {
      auth: () => lambdaError(403, "AccessDeniedException"),
      throttled: () => lambdaError(429, "TooManyRequestsException"),
      misconfigured: () => lambdaError(404, "ResourceNotFoundException"),
      transient: () => lambdaError(502, "ServiceException"),
    },
  });
  return Object.assign(platform, { invocations });
}

/** What the end-to-end fake answers in place of the function, when a test plants it. */
export type InvokeOverride = (
  event: LambdaHttpEvent,
) => Response | undefined | Promise<Response | undefined>;

/** A fake `Invoke` in front of a real handler, for a remote worker end to end. */
export interface InvokeApi {
  /** Its origin: the provider's `endpoint`. */
  readonly url: string;
  /** Each invocation, in order. */
  readonly invocations: InvokeRecord[];
  /** What `GetFunctionConfiguration` answers for the function's `State`. */
  state: "Active" | "Failed";
  /** Plants an answer in place of the function's, until set back to `undefined`. */
  override: InvokeOverride | undefined;
  /** Stops it. */
  close: () => Promise<void>;
}

/**
 * Lambda's `Invoke` and `GetFunctionConfiguration` on a loopback port, the
 * function being `handler` (`createLambdaHandler()`'s result): the event goes
 * to it as Lambda would pass it, and its result comes back as the payload.
 */
export function invokeApi(
  handler: (event: LambdaHttpEvent) => Promise<LambdaHttpResult>,
): InvokeApi {
  const api: Omit<InvokeApi, "url" | "close"> = {
    invocations: [],
    state: "Active",
    override: undefined,
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      if (
        request.method === "GET" &&
        url.pathname ===
          `/2015-03-31/functions/${INVOKE_FUNCTION}/configuration`
      ) {
        return (await signedRightly(request, ""))
          ? Response.json({
              FunctionName: INVOKE_FUNCTION,
              State: api.state,
              Timeout: 900,
            })
          : lambdaError(403, "InvalidSignatureException");
      }
      if (request.method === "GET" && url.pathname.endsWith("/configuration")) {
        return lambdaError(404, "ResourceNotFoundException");
      }
      const event = await admitted(request, api.invocations);
      if (event instanceof Response) return event;
      const planted = await api.override?.(event);
      if (planted !== undefined) return planted;
      return Response.json(await handler(event));
    },
  });
  return Object.assign(api, {
    url: `http://127.0.0.1:${server.port}`,
    close: async () => {
      await server.stop(true);
    },
  });
}
