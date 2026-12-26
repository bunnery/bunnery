/**
 * Internal: the member a remote executor opens dialled sessions through,
 * for a dialler that connects out to a listening worker (`dialWebSocket`).
 * A `Symbol.for` key, so a dialler from another copy of the package still
 * reaches it. Not part of the public API: no entry exports it.
 */

import type { ExecutorDial } from "./session";

export type { DialledRun, ExecutorDial } from "./session";

/** The key of {@link ExecutorDialer} on a `RemoteExecutor`. */
export const DIAL_EXECUTOR: unique symbol = Symbol.for(
  "@bunnery/jobs.remote.dial",
);

/** What the executor answers through {@link DIAL_EXECUTOR}. */
export interface ExecutorDialer {
  /** A new dialled session slot, whose `hello` carries `name` (default: the executor's own). */
  open: (name?: string) => ExecutorDial;
  /** Whether the executor is draining: a dialler opens no new session then. */
  draining: () => boolean;
  /**
   * The stateless-reset token of a datagram connection id, under the
   * executor's current key: what its `welcome` carries and what a `RESET`
   * for that id proves.
   */
  resetToken: (connId: Uint8Array) => Promise<Uint8Array>;
  /** The executor's logger, never throwing. */
  log: (
    level: "debug" | "info" | "warn" | "error",
    message: string,
    fields?: Readonly<
      Record<string, string | number | boolean | null | undefined>
    >,
  ) => void;
}

/** The executor's dial member, or `undefined` for a handler that is not one. */
export function readExecutorDialer(
  executor: unknown,
): ExecutorDialer | undefined {
  // The executor is a fetch handler: a function with members.
  if (
    (typeof executor !== "function" &&
      (typeof executor !== "object" || executor === null)) ||
    !(DIAL_EXECUTOR in executor)
  ) {
    return undefined;
  }
  const dialer = executor[DIAL_EXECUTOR];
  return isExecutorDialer(dialer) ? dialer : undefined;
}

/** Whether `value` has the members of an {@link ExecutorDialer}. */
function isExecutorDialer(value: unknown): value is ExecutorDialer {
  return (
    typeof value === "object" &&
    value !== null &&
    "open" in value &&
    typeof value.open === "function" &&
    "draining" in value &&
    typeof value.draining === "function" &&
    "log" in value &&
    typeof value.log === "function"
  );
}
