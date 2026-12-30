/**
 * What the policy's checks read a section with: an object whose members
 * are still to be checked, one by one. Nothing done at load.
 */
import { ConfigError, toDurationMs } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/contract";

/**
 * An object a check reads member by member: each of the `K` members is
 * still to be checked (other keys are notes, `$`-prefixed).
 */
export type Unchecked<K extends string> = { readonly [P in K]?: unknown };

/** Whether a JSON value is an object (not an array, not `null`). */
export function isJsonObject(
  value: JsonValue | undefined,
): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `value` is a plain object (not an array, not null), read member by member. */
export function isRecord(value: unknown): value is Unchecked<string> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A policy value read as a duration, in milliseconds: `toDurationMs`'s
 * answer for text or an object, and the `ConfigError` it throws for anything
 * else (a bare number, which names the units to write, or another value).
 */
export function readDurationMs(value: unknown, what: string): number {
  if (
    typeof value === "string" ||
    (typeof value === "object" && value !== null)
  ) {
    return toDurationMs(value, what);
  }
  if (typeof value === "number") {
    throw new ConfigError(
      `${what}: a bare number is ambiguous (milliseconds or seconds?); write the unit: "${String(value)}ms", "${String(value)}s", or { seconds: ${String(value)} }`,
      { value },
    );
  }
  throw new ConfigError(
    `${what} must be a positive duration such as "1m", "30s" or { seconds: 30 }; got ${JSON.stringify(value)}`,
    { value },
  );
}

/** Whether `value` is one of `allowed`. */
export function isOneOf<const T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return allowed.some((each) => each === value);
}
