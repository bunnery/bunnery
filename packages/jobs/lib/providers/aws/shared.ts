/**
 * What the AWS providers share: one signed call through the call's
 * `ctx.fetch`, the AWS error table, and the option checks.
 */
import type {
  ProviderCallContext,
  ProviderErrorKind,
} from "../../provider/index";
import type {
  AwsCredentials,
  AwsCredentialSource,
} from "../../provider/auth/index";
import { ProviderError } from "../../provider/index";
import {
  resolveAwsCredentials,
  signAwsRequest,
} from "../../provider/auth/index";
import { readFields, readLogValue, member, text } from "./read";
import type { Fields } from "./read";
import type { JsonValue, LogValue } from "@bunnery/common";
import { parseJson } from "@bunnery/common";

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
  body: JsonValue | undefined,
): string | undefined {
  const raw =
    response.headers.get("x-amzn-errortype") ??
    text(member(body, "__type")) ??
    text(member(body, "code")) ??
    text(member(body, "Code"));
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
  body: JsonValue | undefined,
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
export interface AwsCall<TBody = JsonValue> {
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
  /** The JSON body, when there is one: written with `JSON.stringify`. */
  readonly body?: TBody;
}

/** What a signed call answered: the response and its body read as JSON (or `undefined`). */
export interface AwsAnswer {
  /** The response, its body read. */
  readonly response: Response;
  /** Its body as JSON, or `undefined` when empty or not JSON. */
  readonly body: JsonValue | undefined;
}

/**
 * One signed call through `ctx.fetch` and `ctx.signal`, as every platform call
 * must go. A network failure is `transient`; an abort, the controller's own
 * timeout, goes through as it is.
 */
export async function awsCall<TBody = JsonValue>(
  call: AwsCall<TBody>,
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
  const answerText = await response.text();
  let body: JsonValue | undefined;
  try {
    body = answerText === "" ? undefined : parseJson(answerText);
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
  given: Fields,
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
  given: Fields,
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

/** Reads fixed credentials, or `undefined` when either key is missing or empty. */
function readCredentials(value: LogValue): AwsCredentials | undefined {
  const fields = readFields(value);
  const accessKeyId = fields?.accessKeyId;
  const secretAccessKey = fields?.secretAccessKey;
  if (
    typeof accessKeyId !== "string" ||
    accessKeyId === "" ||
    typeof secretAccessKey !== "string" ||
    secretAccessKey === ""
  ) {
    return undefined;
  }
  const sessionToken = fields?.sessionToken;
  const expiresAt = fields?.expiresAt;
  return {
    accessKeyId,
    secretAccessKey,
    ...(typeof sessionToken === "string" ? { sessionToken } : {}),
    ...(typeof expiresAt === "number" ? { expiresAt } : {}),
  };
}

/**
 * Reads a `credentials` option: fixed credentials, a function returning
 * them (whose answer is read the same way each time it is called), or
 * `{ assumeRole }` with its own optional source; `undefined` when it is none
 * of them.
 */
function readCredentialSource(
  value: LogValue,
): AwsCredentialSource | undefined {
  if (typeof value === "function") {
    const fn = value;
    return async () => {
      const answered = readLogValue(await Reflect.apply(fn, undefined, []));
      const credentials = readCredentials(answered);
      if (credentials === undefined) {
        throw new ProviderError(
          "the credentials function answered no accessKeyId or no secretAccessKey",
          "auth",
        );
      }
      return credentials;
    };
  }
  const fixed = readCredentials(value);
  if (fixed !== undefined) {
    return fixed;
  }
  const role = readFields(readFields(value)?.assumeRole);
  const roleArn = role?.roleArn;
  if (
    role === undefined ||
    typeof roleArn !== "string" ||
    !roleArn.startsWith("arn:")
  ) {
    return undefined;
  }
  const { externalId, sessionName, credentials } = role;
  const inner =
    credentials === undefined ? undefined : readCredentialSource(credentials);
  if (credentials !== undefined && inner === undefined) {
    return undefined;
  }
  return {
    assumeRole: {
      roleArn,
      ...(typeof externalId === "string" ? { externalId } : {}),
      ...(typeof sessionName === "string" ? { sessionName } : {}),
      ...(inner === undefined ? {} : { credentials: inner }),
    },
  };
}

/** Checks the `credentials` option's shape: fixed credentials, a function, or `{ assumeRole }`. */
export function credentialsOption(
  given: Fields,
  issues: Issue[],
): AwsCredentialSource | undefined {
  const value = given.credentials;
  if (value === undefined) {
    return undefined;
  }
  const source = readCredentialSource(value);
  if (source !== undefined) {
    return source;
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
  given: Fields,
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
