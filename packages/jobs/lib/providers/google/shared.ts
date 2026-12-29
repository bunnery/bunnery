/**
 * What the Google Cloud providers share: one authorised call through the
 * call's `ctx.fetch`, Google's error table, and the option checks.
 */
import type {
  ProviderCallContext,
  ProviderErrorKind,
} from "../../provider/index";
import type { GoogleTokenSource } from "../../provider/auth/index";
import { ProviderError } from "../../provider/index";
import { resolveGoogleToken } from "../../provider/auth/index";

/** A Cloud Run region's name: `europe-west1`, `us-central1`, `northamerica-northeast2`. */
export const REGION = /^[a-z]+(?:-[a-z]+)*\d{1,2}$/;

/** A project id (6 to 30 characters, lower case) or a project number. */
export const PROJECT = /^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|\d{1,20})$/;

/** A Cloud Run resource's or a container's name: a DNS label, at most 63 characters. */
export const RESOURCE_NAME = /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The wait after a throttled answer that names none, in ms. Cloud Run's run
 * limit is counted per minute, so a second is too soon.
 */
export const THROTTLE_WAIT_MS = 10_000;

/** Google's canonical error codes (`error.status`), by the kind each means. */
const BY_STATUS: Readonly<Record<string, ProviderErrorKind>> = {
  UNAUTHENTICATED: "auth",
  PERMISSION_DENIED: "auth",
  RESOURCE_EXHAUSTED: "throttled",
  INVALID_ARGUMENT: "misconfigured",
  FAILED_PRECONDITION: "misconfigured",
  NOT_FOUND: "misconfigured",
  OUT_OF_RANGE: "misconfigured",
  UNIMPLEMENTED: "misconfigured",
  ALREADY_EXISTS: "conflict",
  ABORTED: "conflict",
  UNAVAILABLE: "transient",
  INTERNAL: "transient",
  DEADLINE_EXCEEDED: "transient",
  UNKNOWN: "transient",
  CANCELLED: "transient",
};

/**
 * `ErrorInfo` reasons that decide before the status: a spent quota does not
 * clear in a minute, where a rate limit does.
 */
const BY_REASON: Readonly<Record<string, ProviderErrorKind>> = {
  RESOURCE_QUOTA_EXCEEDED: "quota",
  RATE_LIMIT_EXCEEDED: "throttled",
  SERVICE_DISABLED: "misconfigured",
  BILLING_DISABLED: "misconfigured",
  ACCESS_TOKEN_EXPIRED: "auth",
};

/** The kind an HTTP status means, for a body with no code the tables know. */
function byHttpStatus(status: number): ProviderErrorKind {
  if (status === 429) return "throttled";
  if (status === 401 || status === 403) return "auth";
  if (status === 400 || status === 404 || status === 412)
    return "misconfigured";
  return status === 409 ? "conflict" : "transient";
}

/** A Google error body: `{ error: { code, message, status, details } }`. */
interface GoogleErrorBody {
  /** The error. */
  error?: {
    /** The canonical code's name, e.g. `"PERMISSION_DENIED"`. */
    status?: unknown;
    /** Typed details: `ErrorInfo`, `RetryInfo`, `QuotaFailure`, … */
    details?: unknown;
  };
}

/** The detail of a type, by its `@type` suffix, e.g. `"google.rpc.ErrorInfo"`. */
function detailOf(
  details: unknown,
  type: string,
): Record<string, unknown> | undefined {
  if (!Array.isArray(details)) return undefined;
  return details.find(
    (one): one is Record<string, unknown> =>
      typeof one === "object" &&
      one !== null &&
      typeof (one as Record<string, unknown>)["@type"] === "string" &&
      ((one as Record<string, unknown>)["@type"] as string).endsWith(
        `/${type}`,
      ),
  );
}

/** A protobuf duration, `"10s"` or `"1.5s"`, in ms. */
const DURATION = /^(\d+(?:\.\d+)?)s$/;

/** RFC 9110 delay-seconds. */
const DELAY_SECONDS = /^\d+$/;

/** A code shaped like Google's: upper-case words, shown as `platformCode`. */
const CODE = /^[A-Z][A-Z_]{0,63}$/;

/**
 * The `ProviderError` for a Google answer that was not OK. The message names
 * the status and the code only: a Google error message can quote the
 * request.
 */
export function googleError(
  label: string,
  response: Response,
  body: unknown,
): ProviderError {
  const error = (body as GoogleErrorBody | undefined)?.error;
  const status =
    typeof error?.status === "string" && CODE.test(error.status)
      ? error.status
      : undefined;
  const reason = detailOf(error?.details, "google.rpc.ErrorInfo")?.reason;
  const known =
    typeof reason === "string" && Object.hasOwn(BY_REASON, reason)
      ? reason
      : undefined;
  const kind =
    (known === undefined ? undefined : BY_REASON[known]) ??
    (status === undefined ? undefined : BY_STATUS[status]) ??
    byHttpStatus(response.status);
  const delay = detailOf(error?.details, "google.rpc.RetryInfo")?.retryDelay;
  const header = response.headers.get("retry-after")?.trim() ?? "";
  const fromDetail =
    typeof delay === "string" ? DURATION.exec(delay)?.[1] : undefined;
  const retryAfterMs =
    fromDetail !== undefined
      ? Math.ceil(Number(fromDetail) * 1_000)
      : DELAY_SECONDS.test(header)
        ? Number(header) * 1_000
        : kind === "throttled"
          ? THROTTLE_WAIT_MS
          : undefined;
  const platformCode = known ?? status;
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

/** The canonical codes' names, by number, as a failed operation's `error.code` carries them. */
const CODE_NAMES: readonly string[] = [
  "OK",
  "CANCELLED",
  "UNKNOWN",
  "INVALID_ARGUMENT",
  "DEADLINE_EXCEEDED",
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "PERMISSION_DENIED",
  "RESOURCE_EXHAUSTED",
  "FAILED_PRECONDITION",
  "ABORTED",
  "OUT_OF_RANGE",
  "UNIMPLEMENTED",
  "INTERNAL",
  "UNAVAILABLE",
  "DATA_LOSS",
  "UNAUTHENTICATED",
];

/**
 * A finished operation's `error` (`{ code, message }`, the code a number):
 * its code's name, `"UNKNOWN"` for one out of range.
 */
export function operationCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "number" && Number.isInteger(code) && code > 0
    ? (CODE_NAMES[code] ?? "UNKNOWN")
    : "UNKNOWN";
}

/** The `ProviderError` for a finished operation's error, by its code's name. Never its message. */
export function operationError(label: string, code: string): ProviderError {
  return new ProviderError(
    `${label}'s operation failed with ${code}`,
    BY_STATUS[code] ?? "transient",
    { platformCode: code },
  );
}

/** What one call needs. */
export interface GoogleCall {
  /** The API's name for messages, e.g. `"Cloud Run"`. */
  readonly label: string;
  /** Where the token comes from; `undefined` for the default chain. */
  readonly credentials: GoogleTokenSource | undefined;
  /** The URL called. */
  readonly url: string;
  /** The method. Defaults to `GET`. */
  readonly method?: string;
  /** The JSON body, when there is one. */
  readonly body?: unknown;
}

/** What a call answered: the response and its body read as JSON (or `undefined`). */
export interface GoogleAnswer {
  /** The response, its body read. */
  readonly response: Response;
  /** Its body as JSON, or `undefined` when empty or not JSON. */
  readonly body: unknown;
}

/**
 * One call with a bearer token through `ctx.fetch` and `ctx.signal`, as
 * every platform call must go. A network failure is `transient`; an abort,
 * the controller's own timeout, goes through as it is.
 */
export async function googleCall(
  call: GoogleCall,
  ctx: ProviderCallContext,
): Promise<GoogleAnswer> {
  const token = await resolveGoogleToken(call.credentials);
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

/** Checks an optional string option against a pattern; `undefined` when absent. */
export function optionalString(
  given: Record<string, unknown>,
  name: string,
  issues: Issue[],
  pattern: RegExp,
  shape: string,
): string | undefined {
  const value = given[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !pattern.test(value)) {
    issues.push({ message: `${name} must be ${shape}`, path: [name] });
    return undefined;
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

/** Checks the `credentials` option's shape: a service-account key, `{ metadata: true }`, or a function. */
export function credentialsOption(
  given: Record<string, unknown>,
  issues: Issue[],
): GoogleTokenSource | undefined {
  const value = given.credentials;
  if (value === undefined || typeof value === "function") {
    return value as GoogleTokenSource | undefined;
  }
  if (typeof value === "object" && value !== null) {
    const fields = value as Record<string, unknown>;
    if (fields.metadata === true) return value as GoogleTokenSource;
    if (
      typeof fields.client_email === "string" &&
      fields.client_email !== "" &&
      typeof fields.private_key === "string" &&
      fields.private_key !== ""
    ) {
      return value as GoogleTokenSource;
    }
  }
  issues.push({
    message:
      "credentials must be a service-account key ({ client_email, private_key }), { metadata: true }, or a function returning a token",
    path: ["credentials"],
  });
  return undefined;
}

/** How the configured provider gets its token, for `describe()`: never a secret. */
export function accessFact(source: GoogleTokenSource | undefined): string {
  if (source === undefined) return "default chain";
  if (typeof source === "function") return "function";
  return "metadata" in source ? "metadata server" : "service-account key";
}
