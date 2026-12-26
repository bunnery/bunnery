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
) as never;

/** What the executor answers through {@link DIAL_EXECUTOR}. */
export interface ExecutorDialer {
  /** A new dialled session slot, whose `hello` carries `name` (default: the executor's own). */
  open: (name?: string) => ExecutorDial;
  /** Whether the executor is draining: a dialler opens no new session then. */
  draining: () => boolean;
  /** The executor's logger, never throwing. */
  log: (
    level: "debug" | "info" | "warn" | "error",
    message: string,
    fields?: Record<string, unknown>,
  ) => void;
}

/** The executor's dial member, or `undefined` for a handler that is not one. */
export function executorDialer(executor: unknown): ExecutorDialer | undefined {
  const dialer = (executor as { [DIAL_EXECUTOR]?: unknown } | null)?.[
    DIAL_EXECUTOR
  ];
  return typeof dialer === "object" && dialer !== null
    ? (dialer as ExecutorDialer)
    : undefined;
}
