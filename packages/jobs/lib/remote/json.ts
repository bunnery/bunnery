/**
 * JSON readers for the remote-worker protocol: what a frame, a body or a
 * handler's answer holds once it is known to be JSON.
 *
 * Browser-safe: no imports beyond @bunnery/common's browser-safe types.
 */

import type { JsonObject, JsonValue } from "@bunnery/contract";
import { parseJson } from "@bunnery/contract";

/**
 * Whether a value is JSON: a string, a finite number, a boolean, `null`, or
 * an array or plain-object tree of them, every member checked. Nothing is
 * copied. A cyclic object overflows the stack.
 */
function isJsonValue(value: unknown): value is JsonValue {
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      if (value === null) {
        return true;
      }
      if (Array.isArray(value)) {
        return value.every(isJsonValue);
      }
      return Object.values(value).every(isJsonValue);
    default:
      return false;
  }
}

/**
 * Reads a value from outside the program as the JSON it is, each member checked
 * in place (nothing is copied), or `undefined` for anything JSON cannot hold.
 */
export function readJsonValue(value: unknown): JsonValue | undefined {
  return isJsonValue(value) ? value : undefined;
}

/**
 * A value as JSON, the way `JSON.stringify` writes it and `JSON.parse`
 * reads it back (`toJSON` applied, `undefined` members dropped), or
 * `undefined` when it is not JSON-serialisable (a cycle, a bigint, nothing
 * to write).
 */
export function readJsonClone<TValue>(value: TValue): JsonValue | undefined {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return undefined;
  }
  return text === undefined ? undefined : parseJson(text);
}

/** Whether a JSON value is an object (not an array, not `null`). */
export function isJsonObject(
  value: JsonValue | undefined,
): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
