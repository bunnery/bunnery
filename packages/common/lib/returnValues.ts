/**
 * `returns(handler)`: a route handler whose return value is sent as the
 * response when the handler sent none itself.
 *
 * By default a handler's return value is ignored, as in Express. Marking a
 * handler with {@link returns} opts that one handler in: the router reads its
 * return value (a promise's, once it settles) only where it already waits on
 * a handler that has not finished, so an unmarked route costs one check of
 * the marker.
 */
import type { BunResponse } from "./BunResponse";
import { isNodeReadableStream } from "./utils/general";
import type { Jsonify } from "./utils/native";
import {
  isAsyncGeneratorFunction,
  isAsyncIterable,
  isBinaryBody,
} from "./utils/native";

/** The property {@link returns} sets on a handler. */
const RETURNS_VALUE: unique symbol = Symbol("bunnery.returns");

/** A function {@link returns} has marked. */
interface MarkedHandler {
  /** Set by {@link returns}. */
  [RETURNS_VALUE]?: true;
}

/** Any route or error handler {@link returns} can mark. */
type AnyHandler = (...args: never[]) => unknown;

/**
 * Marks a route handler (or an error handler) so that what it returns is
 * sent as the response when it sent none itself:
 *
 * ```ts
 * app.get("/users/:id", returns(async (req) => db.user(req.params.id)));
 * ```
 *
 * The value, or what its promise resolves to, is sent once the handler
 * returns without having called `next()` or responded:
 *
 * - an object, an array, a number or a boolean as JSON (`res.json()`);
 * - a string as text (`res.send()`: `text/plain;charset=utf-8` unless a
 *   type was set);
 * - a `Response` as it is, and bytes, a `Blob`, a stream, `FormData` or
 *   `URLSearchParams` through `res.send()`;
 * - an `Error` goes to the error handlers, as if it had been thrown;
 * - `undefined`, `null` and the response object itself send nothing, and
 *   the request waits as it would without `returns()`.
 *
 * The status is whatever the handler set (`res.status(201); return user`
 * sends `201`), `200` otherwise. A value returned after the handler
 * responded, or a function, symbol or bigint, is not sent and logs one
 * warning per route. A value is never sent once the handler called
 * `next()`. Middleware registered with `use()` is never converted.
 *
 * Returns `handler` itself, with a marker property set: not a wrapper, so
 * its parameter count (which tells an error handler apart) and its identity
 * are unchanged. A function shared between routes is marked for every one
 * of them.
 *
 * Its type is the handler's own, plus a compile-time-only `__returns`
 * property carrying what the handler returns (a promise's value, awaited).
 * In a `defineRoutes()` registry, `RoutesOf` reads it: a route that declares
 * no `responses` gets the returned type as its `200`, and a route that does
 * declare them is held to its declared `200`.
 *
 * @param handler The route handler, or error handler, to opt in.
 * @returns `handler`.
 */
export function returns<THandler extends AnyHandler>(
  handler: THandler,
): THandler & {
  /**
   * What the handler returns, its promise's value awaited. A phantom read
   * by `RoutesOf`; never present at run time.
   */
  readonly __returns?: Awaited<ReturnType<THandler>>;
} {
  (handler as MarkedHandler)[RETURNS_VALUE] = true;
  return handler;
}

/** Whether `T` is a `BunResponse`, of any type arguments: what `return res.status(201)` returns. */
type IsBunResponse<T> =
  T extends BunResponse<infer _Ws, infer _Responses> ? true : false;

/**
 * What a `returns()` handler's return type `R` can send as a body: `R` without
 * what sends nothing (`undefined`, `null`, `void`, the response object) and
 * without errors, which go to the error handlers. An error is recognised by
 * its shape, as TypeScript sees it: any object type with a string `name` and
 * `message` counts as one.
 *
 * @internal
 */
export type ReturnedBody<R> = R extends undefined | null | void
  ? never
  : R extends Error
    ? never
    : IsBunResponse<R> extends true
      ? never
      : R;

/**
 * One returned body `B` as a client receives it: a `Response` is opaque
 * (`unknown`); bytes, a `Blob` or a stream arrive as a `Blob`; a string as
 * the text it is; `FormData`, `URLSearchParams`, an async iterable or a generator
 * function as `unknown`; anything else after JSON (`Jsonify`).
 *
 * @internal
 */
export type ReceivedReturn<B> = B extends Response
  ? unknown
  : B extends Blob | ArrayBufferView | ArrayBufferLike | ReadableStream
    ? Blob
    : B extends string
      ? B
      : B extends
            | FormData
            | URLSearchParams
            | AsyncIterable<unknown>
            | ((...args: never[]) => unknown)
        ? unknown
        : Jsonify<B>;

/**
 * Whether {@link returns} marked `callback`.
 *
 * @internal
 */
export function returnsValue(callback: unknown): boolean {
  return (callback as MarkedHandler | undefined)?.[RETURNS_VALUE] === true;
}

/**
 * What {@link sendReturnValue} did with a value:
 *
 * - `"sent"`: a response was started;
 * - `"error"`: the value is an `Error`, to be handled as a thrown one;
 * - `"none"`: nothing to send (`undefined`, `null`, the response itself);
 * - `"unsendable"`: a function, symbol or bigint, not sent.
 *
 * @internal
 */
export type ReturnOutcome = "sent" | "error" | "none" | "unsendable";

/** Whether `value` is a body `res.send()` passes on as it is. */
function isNativeBody(value: object): boolean {
  return (
    value instanceof Response ||
    isBinaryBody(value) ||
    value instanceof Blob ||
    value instanceof ReadableStream ||
    value instanceof FormData ||
    value instanceof URLSearchParams ||
    isNodeReadableStream(value) ||
    isAsyncIterable(value)
  );
}

/**
 * Sends a marked handler's return `value` on `response`, which has sent
 * nothing yet.
 *
 * @internal
 */
export function sendReturnValue(
  /** What the handler returned (awaited). */
  value: unknown,
  /** The request's response. */
  response: BunResponse,
): ReturnOutcome {
  if (value === undefined || value === null || value === response) {
    return "none";
  }
  switch (typeof value) {
    case "string":
      response.send(value);
      return "sent";
    case "number":
    case "boolean":
      response.json(value);
      return "sent";
    case "object":
      if (value instanceof Error) {
        return "error";
      }
      if (isNativeBody(value)) {
        response.send(value as Parameters<BunResponse["send"]>[0]);
      } else {
        response.json(value as Parameters<BunResponse["json"]>[0]);
      }
      return "sent";
    case "function":
      if (isAsyncGeneratorFunction(value)) {
        response.send(value as Parameters<BunResponse["send"]>[0]);
        return "sent";
      }
      return "unsendable";
    default:
      return "unsendable";
  }
}

/** A returned value, described for a warning. */
function describeValue(value: unknown): string {
  if (Array.isArray(value)) {
    return "an array";
  }
  if (value instanceof Response) {
    return "a Response";
  }
  switch (typeof value) {
    case "object":
      return value === null ? "null" : "an object";
    case "string":
      return "a string";
    case "number":
      return "a number";
    case "boolean":
      return "a boolean";
    case "bigint":
      return "a bigint";
    case "function":
      return "a function";
    case "symbol":
      return "a symbol";
    default:
      return "a value";
  }
}

/**
 * The warning for route `route` (`METHOD path`) whose `returns()` handler
 * returned `value`, which was not sent: `"unsendable"` for a value that
 * cannot be a body, `"after-send"` for one returned after the handler
 * responded.
 *
 * @internal
 */
export function returnValueWarning(
  /** `METHOD path`, the path as registered. */
  route: string,
  /** What the handler returned. */
  value: unknown,
  /** Why it was not sent. */
  reason: "unsendable" | "after-send",
): string {
  return reason === "unsendable"
    ? `${route}: the returns() handler returned ${describeValue(value)}, which cannot be sent as a response body; nothing was sent.`
    : `${route}: the returns() handler returned ${describeValue(value)} after it had already responded; the value was ignored.`;
}

/**
 * Whether a value a `returns()` handler gave back after responding deserves
 * the after-send warning: anything but `undefined`, `null`, the response
 * itself and what `next()` returns (`return next()` is ordinary).
 *
 * @internal
 */
export function isStrayReturn(
  /** What the handler returned. */
  value: unknown,
  /** The request's response. */
  response: BunResponse,
  /** Whether the handler called `next()`. */
  nextCalled: boolean,
): boolean {
  return (
    !nextCalled && value !== undefined && value !== null && value !== response
  );
}
