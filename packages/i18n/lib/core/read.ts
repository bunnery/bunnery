/**
 * Readers for values from outside the program (what a `catch` caught, a
 * rejection's reason): each checks what it reads instead of trusting its
 * type. Browser-safe and pure: nothing done at load.
 */

/**
 * Whatever was thrown (or a promise rejected with) as an `Error`: an
 * `Error` as it is, and anything else wrapped in a new `Error` whose
 * message is the value as a string and whose `cause` is the value itself.
 * A value whose conversion to a string throws is wrapped with its `typeof`
 * as the message.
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

/** The message of whatever was thrown: an `Error`'s own, or the value as a string. */
export function readErrorMessage(value: unknown): string {
  return readError(value).message;
}
