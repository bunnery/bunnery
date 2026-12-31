/**
 * What the Azure providers share: one authorised Azure Resource Manager call
 * through the call's `ctx.fetch`, ARM's error table, and the option checks.
 */
import type {
  ProviderCallContext,
  ProviderErrorKind,
} from "../../provider/index";
import type { AzureTokenSource } from "../../provider/auth/index";
import { ProviderError } from "../../provider/index";
import type { JsonBody } from "./read";
import { resolveAzureToken } from "../../provider/auth/index";
import { readAny, readField, readObject, readPath, readText } from "./read";

/** A subscription id: a GUID. */
export const SUBSCRIPTION =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** A resource group's name: up to 90 letters, digits, `-`, `_`, `.` and parentheses, not ending in a period. */
export const RESOURCE_GROUP = /^[\w\-.()]{0,89}[\w\-()]$/;

/** A Container Apps job's or a container's name: lower case, digits and hyphens. */
export const RESOURCE_NAME = /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The wait after a throttled answer that names none, in ms. ARM usually sends `Retry-After`. */
export const THROTTLE_WAIT_MS = 5_000;

/** ARM's error codes, by the kind each means. The code decides before the status. */
const BY_CODE: Readonly<Record<string, ProviderErrorKind>> = {
  AuthenticationFailed: "auth",
  AuthorizationFailed: "auth",
  InvalidAuthenticationToken: "auth",
  InvalidAuthenticationTokenTenant: "auth",
  ExpiredAuthenticationToken: "auth",
  LinkedAuthorizationFailed: "auth",
  TooManyRequests: "throttled",
  SubscriptionRequestsThrottled: "throttled",
  ResourceRequestsThrottled: "throttled",
  TenantRequestsThrottled: "throttled",
  QuotaExceeded: "quota",
  OperationNotAllowed: "quota",
  ResourceNotFound: "misconfigured",
  ResourceGroupNotFound: "misconfigured",
  SubscriptionNotFound: "misconfigured",
  NotFound: "misconfigured",
  BadRequest: "misconfigured",
  InvalidParameter: "misconfigured",
  InvalidRequestContent: "misconfigured",
  InvalidTemplate: "misconfigured",
  MissingSubscriptionRegistration: "misconfigured",
  Conflict: "conflict",
  AnotherOperationInProgress: "conflict",
  InternalServerError: "transient",
  ServiceUnavailable: "transient",
  GatewayTimeout: "transient",
};

/** The kind an HTTP status means, for a body whose code the table does not know. */
function byStatus(status: number): ProviderErrorKind {
  if (status === 429) return "throttled";
  if (status === 401 || status === 403) return "auth";
  if (status === 400 || status === 404 || status === 412)
    return "misconfigured";
  return status === 409 ? "conflict" : "transient";
}

/** A code shaped like ARM's: a word of letters and digits. */
const CODE = /^[a-z][a-z0-9]{0,63}$/i;

/** An ARM error body's code (`{ error: { code } }`), when it is shaped like one. */
export function armErrorCode(body: object | undefined): string | undefined {
  const code = readPath(body, ["error", "code"], readText);
  return code !== undefined && CODE.test(code) ? code : undefined;
}

/** RFC 9110 delay-seconds. */
const DELAY_SECONDS = /^\d+$/;

/**
 * The `ProviderError` for an ARM answer that was not OK. The message names
 * the status and the code only: an ARM error message can quote the request.
 */
export function armError(
  label: string,
  response: Response,
  body: object | undefined,
): ProviderError {
  const platformCode = armErrorCode(body);
  const kind =
    (platformCode !== undefined && Object.hasOwn(BY_CODE, platformCode)
      ? BY_CODE[platformCode]
      : undefined) ?? byStatus(response.status);
  const header = response.headers.get("retry-after")?.trim() ?? "";
  const retryAfterMs = DELAY_SECONDS.test(header)
    ? Number(header) * 1_000
    : kind === "throttled"
      ? THROTTLE_WAIT_MS
      : undefined;
  return new ProviderError(
    `${label} answered ${response.status}${platformCode === undefined ? "" : ` ${platformCode}`}`,
    kind,
    {
      ...(platformCode === undefined ? {} : { platformCode }),
      status: response.status,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    },
  );
}

/** What one call needs. */
export interface ArmCall {
  /** The service's name for messages, e.g. `"Container Apps"`. */
  readonly label: string;
  /** Where the token comes from; `undefined` for the default chain. */
  readonly credentials: AzureTokenSource | undefined;
  /** The URL called. */
  readonly url: string;
  /** The method. Defaults to `GET`. */
  readonly method?: string;
  /** The JSON body, when there is one. */
  readonly body?: JsonBody;
}

/** What a call answered: the response and its body read as JSON (or `undefined`). */
export interface ArmAnswer {
  /** The response, its body read. */
  readonly response: Response;
  /** Its body as a JSON object, or `undefined` when empty, not JSON or not an object. */
  readonly body: object | undefined;
}

/**
 * One call with a bearer token through `ctx.fetch` and `ctx.signal`, as
 * every platform call must go. A network failure is `transient`; an abort,
 * the controller's own timeout, goes through as it is.
 */
export async function armCall(
  call: ArmCall,
  ctx: ProviderCallContext,
): Promise<ArmAnswer> {
  const token = await resolveAzureToken(call.credentials);
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
  };
  if (call.body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await ctx.fetch(
      new Request(call.url, {
        method: call.method ?? "GET",
        headers,
        ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new ProviderError(`${call.label} did not answer`, "transient", {
      cause: error,
    });
  }
  const text = await response.text();
  let body: object | undefined;
  try {
    body = text === "" ? undefined : readObject(JSON.parse(text));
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
  given: object,
  name: string,
  issues: Issue[],
  pattern?: RegExp,
  shape?: string,
): string {
  const value = readField(given, name, readAny);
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

/** Checks an optional string option against a pattern; `undefined` when absent. */
export function optionalString(
  given: object,
  name: string,
  issues: Issue[],
  pattern: RegExp,
  shape: string,
): string | undefined {
  const value = readField(given, name, readAny);
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ message: `${name} must be ${shape}`, path: [name] });
    return undefined;
  }
  return value;
}

/** Checks an optional duration in ms within `[min, max]`. */
export function optionalMs(
  given: object,
  name: string,
  fallback: number,
  min: number,
  max: number,
  issues: Issue[],
): number {
  const value = readField(given, name, readAny);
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

/** Checks the optional `endpoint`: an absolute http(s) URL, without its trailing slash. */
export function endpointOption(
  given: object,
  fallback: string,
  issues: Issue[],
): string {
  const value = readField(given, "endpoint", readAny);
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

/** A field of a value as a non-empty string, or `undefined`. */
function readFilled(value: unknown, key: string): string | undefined {
  const text = readField(value, key, readText);
  return text === "" ? undefined : text;
}

/**
 * Whether a value is a token source: a function, `{ managedIdentity: true }`
 * or `{ managedIdentity: { clientId } }`, or a tenant and client with a
 * secret or a federated token file, each a non-empty string.
 */
function isTokenSource(value: unknown): value is AzureTokenSource {
  if (typeof value === "function") return true;
  const identity = readField(value, "managedIdentity", readAny);
  if (
    identity === true ||
    readField(identity, "clientId", readText) !== undefined
  ) {
    return true;
  }
  return (
    readFilled(value, "tenantId") !== undefined &&
    readFilled(value, "clientId") !== undefined &&
    (readFilled(value, "clientSecret") !== undefined ||
      readFilled(value, "federatedTokenFile") !== undefined)
  );
}

/** Checks the `credentials` option's shape: a client secret, a federated token file, a managed identity, or a function. */
export function credentialsOption(
  given: object,
  issues: Issue[],
): AzureTokenSource | undefined {
  const value = readField(given, "credentials", readAny);
  if (value === undefined) return undefined;
  if (isTokenSource(value)) return value;
  issues.push({
    message:
      "credentials must be { tenantId, clientId, clientSecret }, { tenantId, clientId, federatedTokenFile }, { managedIdentity }, or a function returning a token",
    path: ["credentials"],
  });
  return undefined;
}

/** How the configured provider gets its token, for `describe()`: never a secret. */
export function accessFact(source: AzureTokenSource | undefined): string {
  if (source === undefined) return "default chain";
  if (typeof source === "function") return "function";
  if ("managedIdentity" in source) return "managed identity";
  return "federatedTokenFile" in source ? "federated token" : "client secret";
}
