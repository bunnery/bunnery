import type { JobState } from "./contract";
import { JOB_STATES } from "./contract";
import { ApiError } from "./errors";

/**
 * Minimal response-shape checks for the reads a screen renders straight
 * into its heading. They are not a schema: each checks only the few fields
 * the screen cannot draw without, so a host answering `{}`, `[]` or a
 * string (a misrouted proxy, a stub, a bug) gets the screen's error state
 * instead of an empty screen or a render crash.
 *
 * The body is already typed, by the route map the typed client reads
 * (`./typed.ts`), so nothing here asserts a type: a check reads the typed
 * fields at run time, where a host that sent something else has left them
 * absent or of another kind.
 */

/** Whether a value is a plain object (not an array, not `null`). */
export function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What `Array.isArray` narrows a `T` to: its array members, or a list of anything for a value of no known type. */
type ListOf<T> = unknown extends T
  ? readonly unknown[]
  : Extract<T, readonly unknown[]>;

/** Whether `value` is an array, narrowed to `T`'s array members (where `Array.isArray` would answer `any[]`). */
export function isList<T>(value: T): value is T & ListOf<T> {
  return Array.isArray(value);
}

/** The values that are not objects. */
type Primitive = string | number | boolean | bigint | symbol | null | undefined;

/** {@link isRecord}, narrowing a typed value to its object members. */
function isObjectOf<T>(value: T): value is Exclude<T, Primitive> {
  return isRecord(value);
}

/**
 * Returns `value` when it is an object passing `check`, typed as the
 * object members of its type (a route that also answers text answers
 * `string | Dto`, of which this keeps `Dto`); otherwise throws an
 * {@link ApiError} of kind `parse`, code `UNEXPECTED_RESPONSE`, so the
 * screen shows its error view (with Retry). `what` names the expected thing
 * ("a job"), `path` the API path read. Checked reads are answers the API
 * gives with `200`, which is the status the error carries.
 */
export function checkShape<T>(
  value: T,
  check: (fields: Exclude<T, Primitive>) => boolean,
  what: string,
  path: string,
): Exclude<T, Primitive> {
  if (isObjectOf(value) && check(value)) {
    return value;
  }
  throw unexpectedResponse(`Expected ${what}, got ${describe(value)}.`, path);
}

/**
 * The {@link ApiError} for a `200` answer that lacks what the screen needs:
 * kind `parse`, code `UNEXPECTED_RESPONSE`, `detail` saying what was
 * expected, `path` the API path read. Its title is the API's English for
 * that code; in another language the screen words it by its code.
 */
export function unexpectedResponse(detail: string, path: string): ApiError {
  return new ApiError({
    kind: "parse",
    status: 200,
    code: "UNEXPECTED_RESPONSE",
    title: "The API answered an unexpected response",
    detail,
    instance: path,
  });
}

/** A short description of what arrived instead. */
function describe<T>(value: T): string {
  if (Array.isArray(value)) {
    return "an array";
  }
  if (value === null) {
    return "null";
  }
  if (isRecord(value)) {
    return "an object without the expected fields";
  }
  return `a ${typeof value}`;
}

/** Whether a value is one of the {@link JOB_STATES}. */
export function isJobState(value: unknown): value is JobState {
  return JOB_STATES.some((state) => state === value);
}
