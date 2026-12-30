import type { LogValue } from "@bunnery/common/lib/logging";

/**
 * Whether `value` is a plain object (not an array, not `null`) whose members
 * may be read one by one, each any value at all: what a stored entry, a
 * parsed message or an options object written in plain JavaScript holds.
 * Internal.
 */
export function isMembers(value: unknown): value is Record<string, LogValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
