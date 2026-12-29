/**
 * `readError`: whatever was thrown, as an `Error`. A module of its own, so
 * a bundle that splits the guards into a chunk does not share a module
 * with an entry that only throws `ConfigError`.
 */

/**
 * Turns whatever was thrown (or a promise rejected with) into an `Error`, for
 * a hook or a log that takes one: an `Error` is returned as it is, and
 * anything else (a string, a number, a plain object, `undefined`) is wrapped
 * in a new `Error` whose message is the value as a string and whose `cause`
 * is the value itself, so nothing is lost.
 *
 * An `Error` from another realm (a worker's, an iframe's) fails
 * `instanceof Error` and is wrapped too; its message and stack stay on the
 * `cause`. A value whose conversion to a string throws (an object with no
 * prototype, or a throwing `toString`) is wrapped with its `typeof` as the
 * message.
 *
 * @param value What a `catch` caught, or a rejection's reason.
 * @returns `value` when it is an `Error`, otherwise a new `Error` with `value` as its `cause`.
 *
 * @example
 * ```ts
 * try {
 *   await run();
 * } catch (thrown) {
 *   onError(readError(thrown)); // onError(error: Error)
 * }
 * ```
 */
export function readError(value: unknown): Error {
  if (value instanceof Error) return value;
  let message: string;
  try {
    message = String(value);
  } catch {
    message = typeof value;
  }
  return new Error(message, { cause: value });
}
