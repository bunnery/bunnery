/**
 * What the AWS providers share: one signed call through the call's
 * `ctx.fetch`, the AWS error table, and the option checks.
 */
import type {
  ProviderCallContext,
  ProviderErrorKind,
} from "../../provider/index";
import type { AwsCredentialSource } from "../../provider/auth/index";
import { ProviderError } from "../../provider/index";
import {
  resolveAwsCredentials,
  signAwsRequest,
} from "../../provider/auth/index";

/** A region's name: `eu-west-1`, `us-gov-west-1`, `ap-southeast-4`. */
export const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;

/** The wait AWS asks for after throttling, when it says none: its APIs send no `Retry-After`. */
export const THROTTLE_WAIT_MS = 2_000;

/** AWS's error codes, by the kind each means. The code decides before the status. */
const BY_CODE: Readonly<Record<string, ProviderErrorKind>> = {
  ThrottlingException: "throttled",
  Throttling: "throttled",
  TooManyRequestsException: "throttled",
  RequestLimitExceeded: "throttled",
  EC2ThrottledException: "throttled",
  LimitExceededException: "quota",
  ServiceQuotaExceededException: "quota",
  ENILimitReachedException: "quota",
  SubnetIPAddressLimitReachedException: "quota",
  AccessDeniedException: "auth",
  UnrecognizedClientException: "auth",
  InvalidSignatureException: "auth",
  ExpiredTokenException: "auth",
  IncompleteSignature: "auth",
  MissingAuthenticationTokenException: "auth",
  BlockedException: "auth",
  ClientException: "misconfigured",
  InvalidParameterException: "misconfigured",
  InvalidParameterValueException: "misconfigured",
  ValidationException: "misconfigured",
  ClusterNotFoundException: "misconfigured",
  PlatformUnknownException: "misconfigured",
  PlatformTaskDefinitionIncompatibilityException: "misconfigured",
  UnsupportedFeatureException: "misconfigured",
  ResourceNotFoundException: "misconfigured",
  InvalidRequestContentException: "misconfigured",
  RequestTooLargeException: "misconfigured",
  InvalidSubnetIDException: "misconfigured",
  InvalidSecurityGroupIDException: "misconfigured",
  KMSAccessDeniedException: "misconfigured",
  KMSNotFoundException: "misconfigured",
  ConflictException: "conflict",
  ResourceConflictException: "conflict",
  ServerException: "transient",
  ServiceException: "transient",
  ServiceUnavailableException: "transient",
  ResourceNotReadyException: "transient",
};

/** The kind a status means, for an error body whose code the table does not know. */
function byStatus(status: number): ProviderErrorKind {
  if (status === 429) return "throttled";
  if (status === 401 || status === 403) return "auth";
  if (status === 400 || status === 404 || status === 413)
    return "misconfigured";
  return status === 409 ? "conflict" : "transient";
}

/**
 * An AWS error body's code: JSON 1.1's `__type` (`"ThrottlingException"`,
 * or `"com.amazonaws.ecs#ThrottlingException"`), REST-JSON's
 * `x-amzn-errortype` header, or a `code`/`Code` field. Only a code the table
 * knows is shown: an API client sees it.
 */
export function awsErrorCode(
  response: Response,
  body: unknown,
): string | undefined {
  const fields = (
    typeof body === "object" && body !== null ? body : {}
  ) as Record<string, unknown>;
  const raw =
    response.headers.get("x-amzn-errortype") ??
    (typeof fields.__type === "string" ? fields.__type : undefined) ??
    (typeof fields.code === "string" ? fields.code : undefined) ??
    (typeof fields.Code === "string" ? fields.Code : undefined);
  if (raw === undefined) return undefined;
  const code = raw.split(":")[0].split("#").at(-1)!.trim();
  return Object.hasOwn(BY_CODE, code) ? code : undefined;
}

/** RFC 9110 delay-seconds. */
const DELAY_SECONDS = /^\d+$/;

/**
 * The `ProviderError` for a response that was not OK. The message says the
 * status and the code only: an AWS error message can quote the request.
 */
export function awsError(
  service: string,
  response: Response,
  body: unknown,
): ProviderError {
  const platformCode = awsErrorCode(response, body);
  const kind =
    (platformCode === undefined ? undefined : BY_CODE[platformCode]) ??
    byStatus(response.status);
  const header = response.headers.get("retry-after")?.trim() ?? "";
  const retryAfterMs = DELAY_SECONDS.test(header)
    ? Number(header) * 1_000
    : kind === "throttled"
      ? THROTTLE_WAIT_MS
      : undefined;
  return new ProviderError(
    `${service} answered ${response.status}${platformCode === undefined ? "" : ` ${platformCode}`}`,
    kind,
    {
      ...(platformCode === undefined ? {} : { platformCode }),
      status: response.status,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    },
  );
}

/** What one signed call needs. */
export interface AwsCall {
  /** The service's signing name, e.g. `"ecs"`. */
  readonly service: string;
  /** Its name for messages, e.g. `"ECS"`. */
  readonly label: string;
  /** The region signed for. */
  readonly region: string;
  /** Where the credentials come from. */
  readonly credentials: AwsCredentialSource | undefined;
  /** The URL called. */
  readonly url: string;
  /** The method. Defaults to `POST`. */
  readonly method?: string;
  /** The headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The JSON body, when there is one. */
  readonly body?: unknown;
}

/** What a signed call answered: the response and its body read as JSON (or `undefined`). */
export interface AwsAnswer {
  /** The response, its body read. */
  readonly response: Response;
  /** Its body as JSON, or `undefined` when empty or not JSON. */
  readonly body: unknown;
}

/**
 * One signed call through `ctx.fetch` and `ctx.signal`, as every platform call
 * must go. A network failure is `transient`; an abort, the controller's own
 * timeout, goes through as it is.
 */
export async function awsCall(
  call: AwsCall,
  ctx: ProviderCallContext,
): Promise<AwsAnswer> {
  const credentials = await resolveAwsCredentials(call.credentials);
  const request = await signAwsRequest(
    new Request(call.url, {
      method: call.method ?? "POST",
      headers: call.headers,
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
      signal: ctx.signal,
    }),
    {
      credentials,
      region: call.region,
      service: call.service,
      now: ctx.now(),
    },
  );
  let response: Response;
  try {
    response = await ctx.fetch(request);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new ProviderError(`${call.label} did not answer`, "transient", {
      cause: error,
    });
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = text === "" ? undefined : JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { response, body };
}

/** One validation issue, the shape `toStandardSchema` takes. */
export interface Issue {
  /** What is wrong. */
  message: string;
  /** The option it is about. */
  path: string[];
}

/** Checks a required non-empty string option, recording an issue when it is not one. */
export function requiredString(
  given: Record<string, unknown>,
  name: string,
  issues: Issue[],
  pattern?: RegExp,
  shape?: string,
): string {
  const value = given[name];
  if (typeof value !== "string" || value.length === 0) {
    issues.push({ message: `${name} is required`, path: [name] });
    return "";
  }
  if (pattern !== undefined && !pattern.test(value)) {
    issues.push({
      message: `${name} must be ${shape ?? "valid"}`,
      path: [name],
    });
  }
  return value;
}

/** Checks an optional duration in ms within `[min, max]`. */
export function optionalMs(
  given: Record<string, unknown>,
  name: string,
  fallback: number,
  min: number,
  max: number,
  issues: Issue[],
): number {
  const value = given[name];
  if (value === undefined) return fallback;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    issues.push({
      message: `${name} must be a whole number of ms from ${min} to ${max}`,
      path: [name],
    });
    return fallback;
  }
  return value;
}

/** Checks the `credentials` option's shape: fixed credentials, a function, or `{ assumeRole }`. */
export function credentialsOption(
  given: Record<string, unknown>,
  issues: Issue[],
): AwsCredentialSource | undefined {
  const value = given.credentials;
  if (value === undefined || typeof value === "function") {
    return value as AwsCredentialSource | undefined;
  }
  if (typeof value === "object" && value !== null) {
    const fields = value as Record<string, unknown>;
    if (
      typeof fields.accessKeyId === "string" &&
      fields.accessKeyId !== "" &&
      typeof fields.secretAccessKey === "string" &&
      fields.secretAccessKey !== ""
    ) {
      return value as AwsCredentialSource;
    }
    const role = fields.assumeRole as Record<string, unknown> | undefined;
    if (
      typeof role === "object" &&
      role !== null &&
      typeof role.roleArn === "string" &&
      role.roleArn.startsWith("arn:")
    ) {
      return value as AwsCredentialSource;
    }
  }
  issues.push({
    message:
      "credentials must be { accessKeyId, secretAccessKey }, a function returning them, or { assumeRole: { roleArn } }",
    path: ["credentials"],
  });
  return undefined;
}

/** Checks the optional `endpoint`: an absolute http(s) URL, without its trailing slash. */
export function endpointOption(
  given: Record<string, unknown>,
  fallback: string,
  issues: Issue[],
): string {
  const value = given.endpoint;
  if (value === undefined) return fallback;
  const url = typeof value === "string" ? URL.parse(value) : null;
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    issues.push({
      message: "endpoint must be an http(s) URL",
      path: ["endpoint"],
    });
    return fallback;
  }
  return url.href.replace(/\/+$/, "");
}

/** The configured provider's facts for `describe()`, never a secret. */
export function credentialsFact(
  source: AwsCredentialSource | undefined,
): string {
  if (source === undefined) return "default chain";
  if (typeof source === "function") return "function";
  return "assumeRole" in source ? "assume role" : "fixed";
}
