/**
 * The management API's problems (RFC 9457): an error a route throws, with
 * its status and code, answered as `application/problem+json`.
 */
import { parseJson } from "@bunnery/contract";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { SecurityApiErrorCode } from "./contract/constants";
import type { ProblemDto } from "./contract/types";

/** Titles by status. */
const TITLES: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  428: "Precondition Required",
  429: "Too Many Requests",
  500: "Internal Server Error",
};

/** An error a route throws to answer a problem. */
export class ApiProblem extends Error {
  /**
   * @param status The HTTP status.
   * @param code The problem's code.
   * @param detail What went wrong, for a person.
   * @param extra More members of the problem body (`params`, `issues`, `current`, `dangerous`, `stepUpUrl`).
   * @param headers Headers the answer carries (`retry-after` on a `429`).
   */
  constructor(
    readonly status: number,
    readonly code: SecurityApiErrorCode,
    detail: string,
    readonly extra: Readonly<
      Partial<Omit<ProblemDto, "type" | "title" | "status" | "code" | "detail">>
    > = {},
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(detail);
    this.name = "ApiProblem";
  }

  /** The problem body. */
  toBody(): ProblemDto {
    return {
      type: `urn:bun-security:problem:${this.code}`,
      title: TITLES[this.status] ?? "Error",
      status: this.status,
      code: this.code,
      detail: this.message,
      ...this.extra,
    };
  }
}

/** The values a problem's detail names: {@link ProblemDto}'s `params`. */
export type ProblemParams = NonNullable<ProblemDto["params"]>;

/**
 * A `404` for `what`, its detail `<what> was not found`. `params` names what
 * it was: its `kind` (`service`, `group`, …) and the values `what` names
 * (`id`, and `scope` for a draft or a version).
 */
export function notFound(
  what: string,
  params: { readonly kind: string } & ProblemParams,
): ApiProblem {
  return new ApiProblem(404, "not_found", `${what} was not found`, { params });
}

/**
 * A `409` with the current state of what was raced. `params` holds the values
 * `detail` names (`kind`, `id`, `revision`), when it names any.
 */
export function conflict<TCurrent>(
  detail: string,
  current: TCurrent,
  params?: ProblemParams,
): ApiProblem {
  const json = asWritten(current);
  return new ApiProblem(409, "conflict", detail, {
    ...(json === undefined ? {} : { current: json }),
    ...(params === undefined ? {} : { params }),
  });
}

/**
 * `value` as the answer carries it: written as JSON and read back
 * (`undefined` when JSON leaves it out). Only on a refusal, where the
 * copy costs nothing a request pays.
 */
export function asWritten<TValue>(value: TValue): JsonValue | undefined {
  if (value === undefined) return undefined;
  return parseJson(JSON.stringify(value));
}

/** An object as it is stored and shown: written as JSON and read back. */
export function writtenObject<TValue extends object>(
  value: TValue,
): JsonObject {
  const json = asWritten(value);
  return typeof json === "object" && json !== null && !Array.isArray(json)
    ? json
    : {};
}

/**
 * The problem for a client error raised outside the API's own code, or
 * `undefined` when `error` is not one: an `http-errors`-shaped error (a
 * `400`, `413` or `415` `status` or `statusCode`, `expose: true`), as @bunnery/common's deferred
 * body read throws for a body over the host's `maxContentLength` (`413`),
 * a body that does not parse as its declared type (`400`), or a refused
 * `Content-Encoding` or charset (`415`). Its message is safe to show, so it
 * is the problem's detail (#883: these used to answer `500 internal`).
 * Another status is not mapped: the API has no code that would name it
 * faithfully, so it stays an internal error.
 */
export function clientErrorProblem<TError>(
  error: TError,
): ApiProblem | undefined {
  if (!(error instanceof Error)) return undefined;
  const status =
    "status" in error && typeof error.status === "number"
      ? error.status
      : "statusCode" in error
        ? error.statusCode
        : undefined;
  if (!("expose" in error) || error.expose !== true) return undefined;
  switch (status) {
    case 400:
      return new ApiProblem(400, "invalid_request", error.message);
    case 413:
      return new ApiProblem(413, "too_large", error.message);
    case 415:
      return new ApiProblem(415, "unsupported_encoding", error.message);
    default:
      return undefined;
  }
}
