/** `lambdaInvoke`: an asynchronous Lambda invocation per summoned unit. */
import type {
  ComputeProvider,
  ProviderCallContext,
  ProviderCheck,
  StandardSchemaV1,
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
} from "../../provider/index";
import type { AwsCredentialSource } from "../../provider/auth/index";
import type { Issue } from "./shared";
import { Buffer } from "node:buffer";
import { toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import {
  awsCall,
  awsError,
  awsErrorCode,
  credentialsFact,
  credentialsOption,
  endpointOption,
  optionalMs,
  REGION,
  requiredString,
} from "./shared";

/**
 * The key of a Lambda invoke's payload that carries the summon:
 * `{ bunJobsSummon: { argv: [...] } }`. The function's handler reads it with
 * `summonedFromArgs(event[SUMMON_PAYLOAD_KEY]?.argv ?? [])`.
 */
export const SUMMON_PAYLOAD_KEY = "bunJobsSummon";

/** What `lambdaInvoke` takes. */
export interface LambdaInvokeOptions {
  /** The AWS region, e.g. `"eu-west-1"`. */
  region: string;
  /**
   * The function's name, e.g. `"jobs-worker"`. A name, not an ARN: 1 to 64
   * letters, digits, `-` and `_`.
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
  /** The API origin, for tests. Defaults to `https://lambda.<region>.amazonaws.com`. */
  endpoint?: string;
  /** How long an invocation may take to register its worker, in ms. Defaults to `60_000`. */
  bootBudget?: number;
}

/** `lambdaInvoke`'s options, checked and defaulted. */
export interface LambdaInvokeConfig {
  /** {@link LambdaInvokeOptions.region}. */
  readonly region: string;
  /** {@link LambdaInvokeOptions.functionName}. */
  readonly functionName: string;
  /** {@link LambdaInvokeOptions.qualifier}, or `undefined` for `$LATEST`. */
  readonly qualifier: string | undefined;
  /** {@link LambdaInvokeOptions.credentials}. */
  readonly credentials: AwsCredentialSource | undefined;
  /** The API origin, with no trailing slash. */
  readonly endpoint: string;
  /** {@link LambdaInvokeOptions.bootBudget}, in ms. */
  readonly bootBudgetMs: number;
}

/** Lambda's limit on an asynchronous invoke's payload, in bytes. */
const LAMBDA_ASYNC_PAYLOAD_LIMIT = 1_048_576;

/** The longest a Lambda invocation runs, in ms (15 minutes). */
const LAMBDA_MAX_DURATION_MS = 900_000;

/** How long to wait before invoking an inactive function again, in ms: it is waking. */
const INACTIVE_RETRY_MS = 30_000;

/** How long to wait while the function is being updated, in ms. */
const UPDATING_RETRY_MS = 5_000;

/** A function name: never an ARN. */
const FUNCTION_NAME = /^[\w-]{1,64}$/;

/** A version or alias. */
const QUALIFIER = /^[\w$-]{1,128}$/;

/** Checks the options. */
function validate(
  input: unknown,
): { value: LambdaInvokeConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return { issues: [{ message: "options are required", path: ["region"] }] };
  }
  const given = input as Record<string, unknown>;
  const issues: Issue[] = [];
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
  const bootBudgetMs = optionalMs(
    given,
    "bootBudget",
    60_000,
    1_000,
    LAMBDA_MAX_DURATION_MS,
    issues,
  );
  const credentials = credentialsOption(given, issues);
  const endpoint = endpointOption(
    given,
    `https://lambda.${region}.amazonaws.com`,
    issues,
  );
  if (issues.length > 0) return { issues };
  return {
    value: {
      region,
      functionName,
      qualifier,
      credentials,
      endpoint,
      bootBudgetMs,
    },
  };
}

/** The config schema `lambdaInvoke` declares. */
const lambdaInvokeSchema: StandardSchemaV1<
  LambdaInvokeOptions,
  LambdaInvokeConfig
> = toStandardSchema<LambdaInvokeOptions, LambdaInvokeConfig>(validate, {
  vendor: "bun-jobs",
});

/** A function's URL under `/2015-03-31/functions/`, or another API version's. */
function functionUrl(
  config: LambdaInvokeConfig,
  version: string,
  tail: string,
): string {
  const query =
    config.qualifier === undefined
      ? ""
      : `?Qualifier=${encodeURIComponent(config.qualifier)}`;
  return `${config.endpoint}/${version}/functions/${config.functionName}/${tail}${query}`;
}

/** The invoke's body, or the reason it cannot be sent. */
function payloadFor(request: Pick<SummonRequest, "argv" | "env">): string {
  if (Object.keys(request.env).length > 0) {
    throw new ProviderError(
      "a Lambda function's environment is its own configuration, not the invocation's: set the policy's env on the function instead",
      "misconfigured",
    );
  }
  const body = JSON.stringify({
    [SUMMON_PAYLOAD_KEY]: { argv: request.argv },
  });
  const bytes = Buffer.byteLength(body);
  if (bytes > LAMBDA_ASYNC_PAYLOAD_LIMIT) {
    throw new ProviderError(
      `the invoke's payload is ${bytes} bytes, over Lambda's ${LAMBDA_ASYNC_PAYLOAD_LIMIT} for an asynchronous invoke`,
      "misconfigured",
    );
  }
  return body;
}

/** The summon facet of a `lambdaInvoke` config. */
function lambdaFacet(config: LambdaInvokeConfig): SummonFacet {
  const capabilities: SummonCapabilities = {
    style: "launch",
    // Lambda's asynchronous invoke takes no idempotency key, and may deliver
    // an event twice: the controller's in-flight marker is the only guard.
    dedupe: { kind: "none" },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    // The worker stops inside the invocation: Lambda's shutdown phase is too
    // short for a drain.
    shutdown: { signal: "none", graceMs: 0 },
    maxLifetimeMs: LAMBDA_MAX_DURATION_MS,
    enforcesLifetime: false,
    maxCountPerCall: 1,
    isolation: { boundary: "microvm", perJob: false, egress: "open" },
  };
  return {
    capabilities,

    // Checked when the controller binds, so a policy with env is refused
    // before anything is invoked.
    preflight: (request) => {
      payloadFor(request);
    },

    async summon(request, ctx) {
      const body = payloadFor(request);
      const { response, body: answer } = await awsCall(
        {
          service: "lambda",
          label: "Lambda",
          region: config.region,
          credentials: config.credentials,
          url: functionUrl(config, "2015-03-31", "invocations"),
          headers: {
            "content-type": "application/json",
            "x-amz-invocation-type": "Event",
          },
          body: JSON.parse(body) as unknown,
        },
        ctx,
      );
      if (response.status === 202) {
        const id = response.headers.get("x-amzn-requestid");
        return { status: "started", handles: id === null ? [] : [id] };
      }
      const code = awsErrorCode(response, answer);
      if (code === "ResourceNotReadyException") {
        // An inactive function: this invoke failed, and Lambda is waking it.
        return {
          status: "unavailable",
          reason: "the function is inactive, and Lambda is waking it",
          retryAfterMs: INACTIVE_RETRY_MS,
        };
      }
      if (code === "ResourceConflictException") {
        return {
          status: "unavailable",
          reason: "the function is being updated",
          retryAfterMs: UPDATING_RETRY_MS,
        };
      }
      throw awsError("Lambda", response, answer);
    },
  };
}

/** What `GetFunctionConfiguration` answers, as far as it is read. */
interface FunctionConfigurationAnswer {
  /** `Pending`, `Active`, `Inactive` or `Failed`. */
  State?: string;
  /** Its timeout, in seconds. */
  Timeout?: number;
}

/** What `GetFunctionEventInvokeConfig` answers, as far as it is read. */
interface EventInvokeConfigAnswer {
  /** How many times Lambda retries a failed asynchronous invocation: 0 to 2. */
  MaximumRetryAttempts?: number;
}

/** The checks `validate()` runs: the credentials, the function, and its retries. */
async function lambdaValidate(
  config: LambdaInvokeConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  const get = async (version: string, tail: string) =>
    await awsCall(
      {
        service: "lambda",
        label: "Lambda",
        region: config.region,
        credentials: config.credentials,
        url: functionUrl(config, version, tail),
        method: "GET",
      },
      ctx,
    );
  const fn = await get("2015-03-31", "configuration");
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
  const checks: ProviderCheck[] = [{ id: "credentials", status: "pass" }];
  const state = (fn.body as FunctionConfigurationAnswer | undefined)?.State;
  checks.push(
    state === "Failed"
      ? {
          id: "function",
          status: "fail",
          detail: `${config.functionName} is Failed`,
        }
      : state === "Inactive"
        ? {
            id: "function",
            status: "warn",
            detail: `${config.functionName} is Inactive: the first summon wakes it, and is retried in 30 s`,
          }
        : { id: "function", status: "pass", detail: config.functionName },
  );
  const retries = await get("2019-09-25", "event-invoke-config");
  const attempts = retries.response.ok
    ? (retries.body as EventInvokeConfigAnswer | undefined)
        ?.MaximumRetryAttempts
    : awsErrorCode(retries.response, retries.body) ===
        "ResourceNotFoundException"
      ? 2
      : undefined;
  checks.push(
    attempts === 0
      ? { id: "async-retries", status: "pass", detail: "0" }
      : attempts === undefined
        ? {
            id: "async-retries",
            status: "warn",
            detail: awsError("Lambda", retries.response, retries.body).message,
          }
        : {
            id: "async-retries",
            status: "warn",
            detail: `Lambda retries a failed invocation ${attempts} times: set the function's MaximumRetryAttempts to 0, or a retry starts a second unit`,
          },
  );
  return checks;
}

/**
 * A compute provider that summons a worker as an asynchronous Lambda
 * invocation (`X-Amz-Invocation-Type: Event`), one per summoned unit. The
 * summon arguments travel in the payload, `{ bunJobsSummon: { argv } }`, and
 * the function's handler runs the worker inside the invocation:
 *
 * ```ts
 * import { lambdaInvoke } from "@bunnery/jobs/providers/aws";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: {
 *     emails: { summoner: lambdaInvoke({ region: "eu-west-1", functionName: "jobs-worker" }) },
 *   },
 * });
 *
 * // The function's handler: a BunJobs with no summon policies.
 * export const handler = async (event: { bunJobsSummon?: { argv: string[] } }, context: { getRemainingTimeInMillis(): number }) => {
 *   const summon = summonedFromArgs(event[SUMMON_PAYLOAD_KEY]?.argv ?? []);
 *   const worker = workers.worker("emails", sendEmail, { summon });
 *   await runSummoned(worker, { summon, mode: "in-invocation", deadline: Date.now() + context.getRemainingTimeInMillis() });
 * };
 * ```
 *
 * - **No dedupe**: an asynchronous invoke takes no idempotency key, and
 *   Lambda may deliver an event twice. Set the function's asynchronous
 *   retries to 0; a duplicate runs as an ordinary worker.
 * - **The policy's `env` is refused**: a function's environment is its own
 *   configuration.
 * - **An inactive function** is `unavailable`, retried in 30 s while Lambda
 *   wakes it; one being updated, in 5 s.
 * - **Isolation is `"microvm"`**: each execution environment is a Firecracker
 *   microVM. Not per job (an invocation's worker runs many jobs), and egress
 *   is "open".
 */
export const lambdaInvoke: ComputeProvider<
  LambdaInvokeOptions,
  LambdaInvokeConfig,
  true
> = defineComputeProvider<LambdaInvokeConfig, LambdaInvokeOptions>({
  name: "@bunnery/jobs:lambda",
  version: "0.1.0",
  kind: "lambda",
  displayName: "AWS Lambda",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#aws-lambda-lambdainvoke",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: lambdaInvokeSchema,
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
  validate: lambdaValidate,
  summon: (config) => lambdaFacet(config),
});
