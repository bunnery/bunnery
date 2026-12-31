/**
 * The error an unusable option or argument throws, and the seam that lets a
 * package built on @bunnery/sql throw its own instead (the pattern of
 * @bunnery/common's `envelopeCodec`).
 *
 * By default @bunnery/sql throws @bunnery/common's `ConfigError`. Every function that
 * can refuse an argument takes a `configError` option, so @bunnery/jobs keeps
 * throwing its own `ConfigError` (and @bunnery/cache a `TypeError`) with the
 * same messages.
 */
import type { JsonValue } from "@bunnery/common/lib/utils/native";
import { ConfigError } from "@bunnery/common/lib/errors";

/**
 * Makes the error an unusable option throws, from its message and the
 * offending values: JSON, safe to log and to answer with.
 */
export type SqlConfigError = (
  message: string,
  details?: Record<string, JsonValue>,
) => Error;

/** Options every refusing function takes. */
export interface SqlErrorOptions {
  /** Makes the error an unusable argument throws. Default: @bunnery/common's `ConfigError`. */
  readonly configError?: SqlConfigError;
}

/** @bunnery/common's `ConfigError`, as a {@link SqlConfigError}. */
export const defaultConfigError: SqlConfigError = (message, details) =>
  new ConfigError(message, details);

/** The error maker `options` names, or the default. */
export function failWith(options: SqlErrorOptions | undefined): SqlConfigError {
  return options?.configError ?? defaultConfigError;
}
