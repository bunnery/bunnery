/**
 * The hint a route gives when its handler returned a value and the request
 * then timed out with nothing sent. A route handler's return value is
 * ignored, as in Express: `app.get("/obj", () => ({ hello: "world" }))`
 * never answers, and fails with `Request Timedout` once the adapter's
 * `requestTimeout` runs out. The router reads the return value it already
 * keeps for the parked layer, only on that timeout, so a request that is
 * answered pays nothing for it.
 */
import type { Unchecked } from "./utils/unchecked";

/** A returned value, described as the hint names it. */
function describeReturned(value: Unchecked, response: object): string {
  if (value === null) {
    return "null";
  }
  if (value === response) {
    return "the response object (res)";
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  if (value instanceof Response) {
    return "a Response";
  }
  switch (typeof value) {
    case "object":
      return "an object";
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
 * The hint's text for route `method path`, whose handler returned `value`
 * (awaited, when it returned a promise) and sent nothing before the request
 * timed out. `response` is the request's response, to recognise a handler
 * returning `res` itself.
 *
 * @internal
 */
export function returnValueHint(
  /** The request's method. */
  method: string,
  /** The route's path as registered, e.g. `/users/:id`. */
  path: string | null | undefined,
  /** What the handler returned, never `undefined`. */
  value: Unchecked,
  /** The request's response. */
  response: object,
): string {
  return `${method} ${path}: the handler returned ${describeReturned(value, response)} and sent no response before the request timed out. @bunnery/common ignores a handler's return value: respond with res.json(), res.send() or res.end(), or mark the handler with returns().`;
}
