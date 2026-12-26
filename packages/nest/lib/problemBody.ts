/**
 * Bodies to answer as `application/problem+json`. A guard that refuses with
 * an `HttpException` carrying a Problem Details body marks the body, and the
 * adapter's `reply()` sends it under that type when Nest's exception layer
 * replies with it. A filter of the application's own that answers another
 * body is unaffected. Not exported from any entry.
 */

/** The marked bodies, by identity: Nest's exception layer replies with the exception's own object. */
const PROBLEM_BODIES = new WeakSet<object>();

/** Marks `body` to be answered as `application/problem+json`, and returns it. */
export function markProblemBody<T extends object>(body: T): T {
  PROBLEM_BODIES.add(body);
  return body;
}

/** Whether `body` was marked by {@link markProblemBody}. */
export function isProblemBody(body: unknown): body is object {
  return typeof body === "object" && body !== null && PROBLEM_BODIES.has(body);
}
