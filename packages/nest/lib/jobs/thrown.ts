/**
 * Reading a caught value for a message, without assuming it is an `Error`:
 * anything can be thrown. Internal.
 */

/** A thrown value's message: an `Error`'s own, anything else as text. */
export function readMessage(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/** A thrown value's stack, when it is an `Error` that has one. */
export function readStack(thrown: unknown): string | undefined {
  return thrown instanceof Error ? thrown.stack : undefined;
}
