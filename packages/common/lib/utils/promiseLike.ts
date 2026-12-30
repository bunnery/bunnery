/**
 * Whether `value` is a promise, or any thenable: an object or function with
 * a `then` method.
 *
 * @internal
 */
export function isPromiseLike<T>(
  value: T | PromiseLike<T>,
): value is PromiseLike<T> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "then" in value &&
    typeof value.then === "function"
  );
}

/**
 * Whether `value` is a native promise, which `Bun.peek` can read without
 * waiting.
 *
 * @internal
 */
export function isNativePromise<T>(value: PromiseLike<T>): value is Promise<T> {
  return value instanceof Promise;
}
