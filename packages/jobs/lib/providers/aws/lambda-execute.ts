/** `lambdaExecute`: each attempt a synchronous Lambda invocation. */
import type {
  ComputeProvider,
  ExecuteFacet,
  ProviderCallContext,
  ProviderCheck,
  StandardSchemaV1,
} from "../../provider/index";
import type { AwsCredentialSource } from "../../provider/auth/index";
import type { LambdaHttpEvent } from "../../remote/adapters/lambda";
import type { Issue } from "./shared";
import { toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  exchangeTransport,
  ProviderError,
} from "../../provider/index";
import {
  awsCall,
  awsError,
  credentialsFact,
  credentialsOption,
  endpointOption,
  REGION,
  requiredString,
} from "./shared";

/** What `lambdaExecute` takes. */
export interface LambdaExecuteOptions {
  /** The AWS region, e.g. `"eu-west-1"`. */
  region: string;
  /**
   * The function's name, e.g. `"reports"`. A name, not an ARN: 1 to 64
   * letters, digits, `-` and `_`. Its handler is `createLambdaHandler()`
   * from `@bunnery/jobs/adapters/lambda`.
   */
  functionName: string;
  /** A version or alias to invoke, e.g. `"live"` or `"7"`. Defaults to none: `$LATEST`. */
  qualifier?: string;
  /**
   * Where the credentials come from: fixed credentials, a function, or
   * `{ assumeRole: { roleArn, externalId? } }`. Defaults to AWS's chain (the
   * environment, web identity, the container endpoint, then the instance's).
   */
  credentials?: AwsCredentialSource;
  /**
   * The API origin, for tests. Defaults to
   * `https://lambda.<region>.amazonaws.com`. `http:` only to a loopback
   * address: the invocations carry the jobs' data.
   */
  endpoint?: string;
}

/** `lambdaExecute`'s options, checked and defaulted. */
export interface LambdaExecuteConfig {
  /** {@link LambdaExecuteOptions.region}. */
  readonly region: string;
  /** {@link LambdaExecuteOptions.functionName}. */
  readonly functionName: string;
  /** {@link LambdaExecuteOptions.qualifier}, or `undefined` for `$LATEST`. */
  readonly qualifier: string | undefined;
  /** {@link LambdaExecuteOptions.credentials}. */
  readonly credentials: AwsCredentialSource | undefined;
  /** The API origin, with no trailing slash. */
  readonly endpoint: string;
}

/** The longest a Lambda invocation runs, in ms (15 minutes). */
const LAMBDA_MAX_DURATION_MS = 900_000;

/** A synchronous invoke's payload ceiling, in bytes: 6 MB. */
const LAMBDA_SYNC_PAYLOAD_LIMIT = 6_291_456;

/** Room in the payload for the event around the body: its headers and fields. */
const EVENT_HEADROOM = 16_384;

/**
 * The largest request body the facet carries: what fits in the 6 MB payload
 * as base64, beside the event's headers and fields (4,706,304 bytes).
 */
const LAMBDA_MAX_MESSAGE_BYTES =
  ((LAMBDA_SYNC_PAYLOAD_LIMIT - EVENT_HEADROOM) / 4) * 3;

/** A function name: never an ARN. */
const FUNCTION_NAME = /^[\w-]{1,64}$/;

/** A version or alias. */
const QUALIFIER = /^[\w$-]{1,128}$/;

/** Host names `http:` is accepted for. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** The keys `lambdaExecute` takes. */
const KEYS = new Set([
  "region",
  "functionName",
  "qualifier",
  "credentials",
  "endpoint",
]);

/** An object's members, as the shared option checks read them. */
type Members = Parameters<typeof requiredString>[0];

/** Whether `value` is an object whose members can be read one by one. */
function isMembers(value: unknown): value is Members {
  return typeof value === "object" && value !== null;
}

/** Checks the options. */
function validate(
  input: unknown,
): { value: LambdaExecuteConfig } | { issues: Issue[] } {
  if (!isMembers(input)) {
    return { issues: [{ message: "options are required", path: ["region"] }] };
  }
  const given = input;
  const issues: Issue[] = [];
  for (const key of Object.keys(given)) {
    if (!KEYS.has(key)) {
      issues.push({
        message: `lambdaExecute does not take ${key}`,
        path: [key],
      });
    }
  }
  const region = requiredString(
    given,
    "region",
    issues,
    REGION,
    'a region such as "eu-west-1"',
  );
  const functionName = requiredString(
    given,
    "functionName",
    issues,
    FUNCTION_NAME,
    "the function's name (not its ARN): 1 to 64 letters, digits, - and _",
  );
  let qualifier: string | undefined;
  if (given.qualifier !== undefined) {
    if (
      typeof given.qualifier === "string" &&
      QUALIFIER.test(given.qualifier)
    ) {
      qualifier = given.qualifier;
    } else {
      issues.push({
        message: 'qualifier must be a version or an alias, e.g. "live"',
        path: ["qualifier"],
      });
    }
  }
  const credentials = credentialsOption(given, issues);
  const endpoint = endpointOption(
    given,
    `https://lambda.${region}.amazonaws.com`,
    issues,
  );
  const url = URL.parse(endpoint);
  if (
    url !== null &&
    url.protocol === "http:" &&
    !LOOPBACK.test(url.hostname)
  ) {
    issues.push({
      message:
        "endpoint must be https: unless it is a loopback address: the invocations carry the jobs' data",
      path: ["endpoint"],
    });
  }
  if (issues.length > 0) return { issues };
  return {
    value: { region, functionName, qualifier, credentials, endpoint },
  };
}

/** The config schema `lambdaExecute` declares. */
const lambdaExecuteSchema: StandardSchemaV1<
  LambdaExecuteOptions,
  LambdaExecuteConfig
> = toStandardSchema<LambdaExecuteOptions, LambdaExecuteConfig>(validate, {
  vendor: "bun-jobs",
});

/** The function's URL under `/2015-03-31/functions/`, with its qualifier. */
function functionUrl(config: LambdaExecuteConfig, tail: string): string {
  const query =
    config.qualifier === undefined
      ? ""
      : `?Qualifier=${encodeURIComponent(config.qualifier)}`;
  return `${config.endpoint}/2015-03-31/functions/${config.functionName}/${tail}${query}`;
}

/** Turns the worker's signed request into the event, the body as its exact bytes in base64. */
async function toEvent(
  request: Request,
): Promise<LambdaHttpEvent & { routeKey: "$default" }> {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  let cookies: string[] | undefined;
  for (const [name, value] of request.headers) {
    if (name === "cookie") {
      cookies = value.split("; ");
    } else {
      headers[name] = value;
    }
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers,
    ...(cookies === undefined ? {} : { cookies }),
    ...(bytes.byteLength === 0 ? {} : { body: bytes.toBase64() }),
    isBase64Encoded: bytes.byteLength > 0,
    requestContext: {
      domainName: url.host,
      http: { method: request.method },
    },
  };
}

/**
 * A payload format 2.0 result, as far as it is read: `createLambdaHandler()`'s
 * shape, with what another handler might leave out made optional.
 */
interface InvokeResult {
  statusCode: number;
  headers?: Record<string, string>;
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
}

/** Whether a function's answer is a payload format 2.0 result. */
function isResult(value: unknown): value is InvokeResult {
  if (!isMembers(value)) return false;
  const result = value;
  return (
    Number.isSafeInteger(result.statusCode) &&
    (result.body === undefined || typeof result.body === "string") &&
    (result.headers === undefined ||
      (typeof result.headers === "object" && result.headers !== null))
  );
}

/** The executor's response, rebuilt from the function's result. */
function fromResult(result: InvokeResult): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(result.headers ?? {})) {
    if (typeof value === "string") headers.set(name, value);
  }
  for (const cookie of result.cookies ?? []) {
    headers.append("set-cookie", cookie);
  }
  const body =
    result.body === undefined
      ? null
      : result.isBase64Encoded === true
        ? Uint8Array.fromBase64(result.body)
        : result.body;
  return new Response(body, { status: result.statusCode, headers });
}

/** The execute facet of a `lambdaExecute` config. */
function lambdaExecuteFacet(config: LambdaExecuteConfig): ExecuteFacet {
  const label = `lambda:${config.functionName}${config.qualifier === undefined ? "" : `:${config.qualifier}`}`;
  return exchangeTransport({
    binding: "http",
    maxDurationMs: LAMBDA_MAX_DURATION_MS,
    maxMessageBytes: LAMBDA_MAX_MESSAGE_BYTES,
    // TLS to AWS's API, or http: to a loopback address, which validation
    // allows alone.
    confidential: true,
    // A synchronous invoke answers once the function has returned.
    streaming: false,
    locate: async () => ({ url: functionUrl(config, "invocations"), label }),
    send: async (request, ctx) => {
      const event = await toEvent(request);
      const payload = JSON.stringify(event);
      if (payload.length > LAMBDA_SYNC_PAYLOAD_LIMIT) {
        throw new ProviderError(
          `the invocation's payload is ${payload.length} bytes, over Lambda's ${LAMBDA_SYNC_PAYLOAD_LIMIT} for a synchronous invoke`,
          "misconfigured",
        );
      }
      const { response, body } = await awsCall(
        {
          service: "lambda",
          label: "Lambda",
          region: config.region,
          credentials: config.credentials,
          url: functionUrl(config, "invocations"),
          headers: {
            "content-type": "application/json",
            "x-amz-invocation-type": "RequestResponse",
          },
          body: event,
        },
        ctx,
      );
      if (!response.ok) {
        throw awsError("Lambda", response, body);
      }
      const failure = response.headers.get("x-amz-function-error");
      if (failure !== null) {
        // The function did not return: it threw, ran out of time or memory.
        // Whether the job ran is unknown, as after a connection cut.
        throw new ProviderError(
          `the function ${config.functionName} failed (${failure === "Unhandled" ? "Unhandled" : "Handled"}) instead of answering`,
          "transient",
          { status: response.status },
        );
      }
      if (!isResult(body)) {
        throw new ProviderError(
          `the function ${config.functionName} answered something other than a payload format 2.0 result: its handler should be createLambdaHandler()`,
          "misconfigured",
          { status: response.status },
        );
      }
      return fromResult(body);
    },
  });
}

/** What `GetFunctionConfiguration` answers, as far as it is read. */
interface FunctionConfigurationAnswer {
  /** `Pending`, `Active`, `Inactive` or `Failed`. */
  State?: string;
  /** Its timeout, in seconds. */
  Timeout?: number;
}

/** The checks `validate()` runs: the credentials and the function. */
async function lambdaExecuteValidate(
  config: LambdaExecuteConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  const fn = await awsCall(
    {
      service: "lambda",
      label: "Lambda",
      region: config.region,
      credentials: config.credentials,
      url: functionUrl(config, "configuration"),
      method: "GET",
    },
    ctx,
  );
  if (!fn.response.ok) {
    const error = awsError("Lambda", fn.response, fn.body);
    if (error.kind === "auth") {
      return [{ id: "credentials", status: "fail", detail: error.message }];
    }
    return [
      { id: "credentials", status: "pass" },
      {
        id: "function",
        status: "fail",
        detail:
          error.platformCode === "ResourceNotFoundException"
            ? `no function ${config.functionName} in ${config.region}`
            : error.message,
      },
    ];
  }
  const answer: FunctionConfigurationAnswer = isMembers(fn.body)
    ? {
        State: typeof fn.body.State === "string" ? fn.body.State : undefined,
        Timeout:
          typeof fn.body.Timeout === "number" ? fn.body.Timeout : undefined,
      }
    : {};
  return [
    { id: "credentials", status: "pass" },
    answer.State === "Failed"
      ? {
          id: "function",
          status: "fail",
          detail: `${config.functionName} is Failed`,
        }
      : { id: "function", status: "pass", detail: config.functionName },
    ...(answer.Timeout === undefined
      ? []
      : [
          {
            id: "timeout",
            status: "pass" as const,
            detail: `${answer.Timeout} s: set the handler's maxDurationMs below it`,
          },
        ]),
  ];
}

/**
 * An execute provider that runs each attempt as a synchronous Lambda
 * invocation (`X-Amz-Invocation-Type: RequestResponse`), signed with SigV4,
 * with no function URL: the function needs no public address. Each request
 * the worker signs travels as a payload format 2.0 event, so the function's
 * handler is the same `createLambdaHandler()` a function URL would run:
 *
 * ```ts
 * import { lambdaExecute } from "@bunnery/jobs/providers/aws";
 *
 * const worker = jobs.remoteWorker("reports", {
 *   provider: lambdaExecute({ region: "eu-west-1", functionName: "reports" }),
 *   secret: process.env.BUN_JOBS_SECRET!,
 * });
 * ```
 *
 * - **The binding is `http`**: a synchronous invoke answers once the
 *   function has returned, so no progress arrives during an attempt.
 * - **Limits**: 15 minutes per attempt, about 4.5 MB of request body
 *   (4,706,304 bytes: a synchronous invoke's 6 MB of payload, the body in
 *   base64 beside the event's headers).
 * - **A function error** (`X-Amz-Function-Error`: it threw past the adapter,
 *   timed out, or ran out of memory) is `transient`: whether the job ran is
 *   unknown. An answer that is not a payload format 2.0 result is
 *   `misconfigured`. Lambda's own errors map as `lambdaInvoke`'s do
 *   (throttling, quota, auth).
 */
export const lambdaExecute: ComputeProvider<
  LambdaExecuteOptions,
  LambdaExecuteConfig,
  false,
  true
> = defineComputeProvider<LambdaExecuteConfig, LambdaExecuteOptions>({
  name: "@bunnery/jobs:lambda-execute",
  version: "0.1.0",
  kind: "lambda-execute",
  displayName: "AWS Lambda (execute)",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#aws-lambda-as-an-executor-lambdaexecute",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: lambdaExecuteSchema,
  secrets: [
    "credentials.secretAccessKey",
    "credentials.sessionToken",
    "credentials.assumeRole.credentials.secretAccessKey",
    "credentials.assumeRole.credentials.sessionToken",
  ],
  describe: (config) => ({
    region: config.region,
    functionName: config.functionName,
    qualifier: config.qualifier ?? "$LATEST",
    signing: credentialsFact(config.credentials),
  }),
  validate: lambdaExecuteValidate,
  execute: (config) => lambdaExecuteFacet(config),
});
