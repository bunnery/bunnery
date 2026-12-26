import type { AwsCredentials } from "../../../lib/provider/auth/index";
import type {
  FakePlatform,
  FakePlatformState,
} from "../../../lib/provider/testing/index";
import { signAwsRequest } from "../../../lib/provider/auth/index";
import { fakePlatform } from "../../../lib/provider/testing/index";

/**
 * A fake of Lambda's REST API, for `lambdaInvoke`: `Invoke` (asynchronous
 * only), `GetFunctionConfiguration` and `GetFunctionEventInvokeConfig`, each
 * failure rendered as Lambda renders it (its status, `x-amzn-ErrorType`, a
 * JSON body). Every request's SigV4 signature for service `lambda` is checked
 * by signing it again, or only its shape under the conformance kit's secret
 * canaries. It follows AWS's documentation, not a live call.
 */

/** The credentials the fake accepts. Test values, not a key. */
export const FAKE_LAMBDA_CREDENTIALS: AwsCredentials = {
  accessKeyId: "AKIDFAKELAMBDA",
  secretAccessKey: "fake-lambda-secret-not-a-real-key",
};

/** The region it signs for. */
export const FAKE_LAMBDA_REGION = "eu-west-1";

/** The function it knows. */
export const FAKE_FUNCTION = "jobs-worker";

/** A Lambda error answer. */
function lambdaError(
  status: number,
  type: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { Type: "User", message: `fake Lambda: ${type}` },
    {
      status,
      headers: { "x-amzn-errortype": type, ...headers },
    },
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
      credentials: FAKE_LAMBDA_CREDENTIALS,
      region: FAKE_LAMBDA_REGION,
      service: "lambda",
      now: when,
    },
  );
  return again.headers.get("authorization") === authorization;
}

/** A signature's shape, for a secret the fake does not know: the kit's canary. */
const SIGNATURE_SHAPE = new RegExp(
  `^AWS4-HMAC-SHA256 Credential=${FAKE_LAMBDA_CREDENTIALS.accessKeyId}/\\d{8}/${FAKE_LAMBDA_REGION}/lambda/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$`,
);

/** One invocation the fake received. */
export interface FakeInvocation {
  /** The function named in the path. */
  readonly functionName: string;
  /** The `Qualifier` query parameter, or `null`. */
  readonly qualifier: string | null;
  /** `X-Amz-Invocation-Type`. */
  readonly invocationType: string | null;
  /** The payload, parsed. */
  readonly payload: unknown;
}

/** What the fake saw, and how a test steers it. */
export interface FakeLambda {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** Each invocation, in order. */
  invocations: FakeInvocation[];
  /** The function's `State`, which `Invoke` and `GetFunctionConfiguration` follow. */
  state: "Active" | "Inactive" | "Pending" | "Failed";
  /** Its `MaximumRetryAttempts`, or `undefined` for no event-invoke config (Lambda's default, 2). */
  maximumRetryAttempts: number | undefined;
}

/** Starts the fake on a free port. Close it after the test. */
export async function lambdaFake(
  options: {
    /** Whether a signature is checked by signing again (default), or only its shape. */
    verify?: "signature" | "shape";
  } = {},
): Promise<FakeLambda> {
  const verify = options.verify ?? "signature";
  const fake: Omit<FakeLambda, "platform"> = {
    invocations: [],
    state: "Active",
    maximumRetryAttempts: 0,
  };

  /** The checks every route makes first: the signature, and the function. */
  const refused = async (
    request: Request,
    body: string,
  ): Promise<Response | undefined> => {
    if (
      verify === "signature"
        ? !(await signedRightly(request, body))
        : !SIGNATURE_SHAPE.test(request.headers.get("authorization") ?? "")
    ) {
      return lambdaError(403, "InvalidSignatureException");
    }
    const name = (request as Request & { params?: Record<string, string> })
      .params?.name;
    return name === FAKE_FUNCTION
      ? undefined
      : lambdaError(404, "ResourceNotFoundException");
  };

  const invoke = async (
    request: Request,
    state: FakePlatformState,
  ): Promise<Response> => {
    const text = await request.text();
    const refusal = await refused(request, text);
    if (refusal !== undefined) return refusal;
    const url = new URL(request.url);
    const payload = JSON.parse(text) as {
      bunJobsSummon?: { argv?: unknown };
    };
    fake.invocations.push({
      functionName: FAKE_FUNCTION,
      qualifier: url.searchParams.get("Qualifier"),
      invocationType: request.headers.get("x-amz-invocation-type"),
      payload,
    });
    if (request.headers.get("x-amz-invocation-type") !== "Event") {
      return lambdaError(400, "InvalidRequestContentException");
    }
    if (fake.state === "Inactive") {
      return lambdaError(502, "ResourceNotReadyException");
    }
    if (fake.state === "Pending") {
      return lambdaError(409, "ResourceConflictException");
    }
    const argv = payload.bunJobsSummon?.argv;
    if (
      !Array.isArray(argv) ||
      !argv.every((one) => typeof one === "string") ||
      text.length > 1_048_576
    ) {
      return lambdaError(400, "InvalidRequestContentException");
    }
    // The request id is the fake's handle for the unit, as the kit reads it.
    const unit = state.start({ argv: argv as string[] });
    return new Response(null, {
      status: 202,
      headers: { "x-amzn-requestid": unit.handle },
    });
  };

  const platform = await fakePlatform(
    {
      "POST /2015-03-31/functions/:name/invocations": invoke,
      "GET /2015-03-31/functions/:name/configuration": async (request) =>
        (await refused(request, "")) ??
        Response.json({
          FunctionName: FAKE_FUNCTION,
          State: fake.state,
          Timeout: 900,
        }),
      "GET /2019-09-25/functions/:name/event-invoke-config": async (request) =>
        (await refused(request, "")) ??
        (fake.maximumRetryAttempts === undefined
          ? lambdaError(404, "ResourceNotFoundException")
          : Response.json({
              MaximumRetryAttempts: fake.maximumRetryAttempts,
            })),
    },
    {
      faults: {
        transient: () => lambdaError(500, "ServiceException"),
        throttled: (_request, { retryAfterMs }) =>
          lambdaError(429, "TooManyRequestsException", {
            "retry-after": String(Math.ceil(retryAfterMs / 1000)),
          }),
        quota: () => lambdaError(502, "ENILimitReachedException"),
        auth: () => lambdaError(403, "UnrecognizedClientException"),
        misconfigured: () => lambdaError(404, "ResourceNotFoundException"),
        // Lambda has no "conflict" a summon can cause; a 409 with a code the
        // provider does not know is the kit's stand-in.
        conflict: () =>
          Response.json({ message: "fake Lambda: conflict" }, { status: 409 }),
        // Lambda's way of having no capacity for a function: it is inactive.
        "capacity-200": () => lambdaError(502, "ResourceNotReadyException"),
      },
    },
  );
  return Object.assign(fake, { platform });
}
