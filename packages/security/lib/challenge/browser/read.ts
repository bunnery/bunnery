/**
 * Reading a refusal's JSON in the browser: the widgets import no package at
 * run time, so these small guards stand in for the server's.
 */
import type { JsonObject, JsonValue } from "@bunnery/contract";

/** Whether `value` is a JSON object (not an array, not `null`). */
export function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Member `key` of `value` when it is an object; `undefined` otherwise. */
export function memberOf(
  value: JsonValue | undefined,
  key: string,
): JsonValue | undefined {
  return isObject(value) ? value[key] : undefined;
}
