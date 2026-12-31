/**
 * Values that may or may not be promises (no `await` on the hot
 * path while every rule in play is local). A synchronous store keeps a
 * request synchronous end to end; an asynchronous one makes it a promise.
 */

/** A value, or a promise of it. */
export type MaybePromise<T> = T | Promise<T>;

/** Whether `value` is a promise (or any thenable). */
export function isThenable<T>(
  value: T | PromiseLike<T>,
): value is PromiseLike<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof value.then === "function"
  );
}

/** Whether no value in `values` is a promise (each is checked until one is). */
export function noneThenable<T>(
  values: readonly (T | PromiseLike<T>)[],
): values is readonly T[] {
  for (const value of values) {
    if (isThenable(value)) return false;
  }
  return true;
}

/** `fn(value)`, now or once `value` settles. */
export function then<T, R>(
  value: MaybePromise<T>,
  fn: (resolved: T) => MaybePromise<R>,
): MaybePromise<R> {
  return isThenable(value) ? Promise.resolve(value).then(fn) : fn(value);
}

/** Every value, now when none is a promise. */
export function all<T>(
  values: readonly MaybePromise<T>[],
): MaybePromise<readonly T[]> {
  return noneThenable(values) ? values : Promise.all(values);
}
