import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { ApiErrorCode, ProblemDto, ProblemIssueDto } from "./types";
import { parseJson } from "@bunnery/contract";
import { requestFailedTitle } from "./text";

/**
 * A problem's whitelisted context: JSON, as the problem arrived (the
 * contract's `ProblemDto` leaves its values untyped).
 */
export type ProblemContext = JsonObject;

/** A problem body as it arrives: the contract's {@link ProblemDto}, its context JSON. */
export type WireProblem = Omit<ProblemDto, "context"> & {
  /** Whitelisted context, e.g. `{ queue: "emails" }`. */
  context?: ProblemContext;
};

/**
 * Every code an {@link ApiError} carries: a problem's (the API's closed
 * `ApiErrorCode`, `HTTP_<status>` among them, for an error that was not
 * problem+json), or one the UI raises itself for a call that produced no
 * usable answer. A comparison against a code outside it does not compile.
 */
export type UiErrorCode =
  | ApiErrorCode
  /** No response arrived. */
  | "NETWORK_ERROR"
  /** A 2xx whose body was not JSON. */
  | "INVALID_RESPONSE"
  /** A 2xx whose JSON lacked the fields a screen needs (`checkShape`). */
  | "UNEXPECTED_RESPONSE";

/** Where an {@link ApiError} came from. */
export type ApiErrorKind =
  /** The API answered with an `application/problem+json` body. */
  | "problem"
  /** The API (or something in front of it) answered an error that was not problem+json. */
  | "http"
  /** No response arrived: offline, DNS, CORS, connection reset. */
  | "network"
  /** A 2xx whose body was not the JSON it should have been. */
  | "parse";

/** Fields an {@link ApiError} is built from. */
export interface ApiErrorInit {
  /** Where the error came from. */
  kind: ApiErrorKind;
  /** HTTP status, or `0` for a network error. */
  status: number;
  /** Machine code: the problem's `code`, or `NETWORK_ERROR` / `HTTP_<status>` / `INVALID_RESPONSE` / `UNEXPECTED_RESPONSE`. */
  code: UiErrorCode;
  /** Short title. */
  title: string;
  /** Human detail, when there is one. */
  detail?: string;
  /** The problem's `type` URI, when it was a problem. */
  type?: string;
  /** Validation issues, for `VALIDATION`. */
  issues?: ProblemIssueDto[];
  /** The problem's whitelisted context. */
  context?: ProblemContext;
  /** The request path that failed. */
  instance?: string;
  /** The underlying error (network/parse failures). */
  cause?: Error;
}

/**
 * Every failed API call, whatever went wrong. A problem+json response keeps
 * its fields verbatim; anything else is mapped onto the same shape so a
 * screen has one thing to render.
 */
export class ApiError extends Error {
  /** Where the error came from. */
  readonly kind: ApiErrorKind;
  /** HTTP status, or `0` for a network error. */
  readonly status: number;
  /** Machine code, e.g. `QUEUE_NOT_FOUND`: a closed union, {@link UiErrorCode}. */
  readonly code: UiErrorCode;
  /** Short, stable title. */
  readonly title: string;
  /** Human detail for this occurrence. */
  readonly detail: string | undefined;
  /** The problem's `type` URI (`urn:bun-jobs:error:<CODE>`), when it was a problem. */
  readonly type: string | undefined;
  /** Validation issues, for `VALIDATION`. */
  readonly issues: ProblemIssueDto[];
  /** Whitelisted context, e.g. `{ queue: "emails" }`. */
  readonly context: ProblemContext;
  /** The request path that failed. */
  readonly instance: string | undefined;

  constructor(init: ApiErrorInit) {
    super(init.detail ?? init.title, { cause: init.cause });
    this.name = "ApiError";
    this.kind = init.kind;
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail;
    this.type = init.type;
    this.issues = init.issues ?? [];
    this.context = init.context ?? {};
    this.instance = init.instance;
  }

  /** Builds one from a problem body. */
  static fromProblem(problem: WireProblem): ApiError {
    return new ApiError({
      kind: "problem",
      status: problem.status,
      code: problem.code,
      title: problem.title,
      detail: problem.detail,
      type: problem.type,
      issues: problem.issues,
      context: problem.context,
      instance: problem.instance,
    });
  }

  /** Whether the caller is not signed in or not allowed (401/403). */
  get isAuth(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

/** Whether a value is an {@link ApiError}. */
export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/**
 * Whether a parsed body has the fields a problem must carry, and a context
 * that is an object when it has one.
 */
export function isProblem(value: unknown): value is WireProblem {
  return (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    typeof value.status === "number" &&
    "code" in value &&
    typeof value.code === "string" &&
    "title" in value &&
    typeof value.title === "string" &&
    (!("context" in value) ||
      value.context === undefined ||
      (typeof value.context === "object" &&
        value.context !== null &&
        !Array.isArray(value.context)))
  );
}

/** Whether a `Content-Type` names JSON (`application/json` or any `+json`). */
export function isJsonType(contentType: string): boolean {
  const media = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return media === "application/json" || media.endsWith("+json");
}

/** Parses JSON text, or answers `undefined` when it is not JSON. */
export function tryParse(text: string): { value: JsonValue } | undefined {
  try {
    return { value: parseJson(text) };
  } catch {
    return undefined;
  }
}

/** Turns an error response into an {@link ApiError}: its problem's fields when it is problem+json, else an `http` error with a snippet of the body. */
export function errorFromResponse(
  response: Response,
  text: string,
  path: string,
): ApiError {
  const parsed = isJsonType(response.headers.get("content-type") ?? "")
    ? tryParse(text)
    : undefined;
  if (parsed && isProblem(parsed.value)) {
    const problem: WireProblem = parsed.value;
    return ApiError.fromProblem({ ...problem, status: response.status });
  }
  const snippet = text.trim().slice(0, 300);
  return new ApiError({
    kind: "http",
    status: response.status,
    code: `HTTP_${response.status}`,
    // No status text (an HTTP/2 answer has none): "Request failed (502)";
    // in another language the screen words every `HTTP_<status>` by its code.
    title: response.statusText || requestFailedTitle(response.status),
    detail: snippet || undefined,
    instance: path,
  });
}
