/**
 * The checks that tell a value the client carries is JSON: what a GraphQL
 * response's `errors` and `extensions`, an event's `data` or a frame read
 * from the wire must be before they are typed as JSON. Internal: no entry
 * re-exports them.
 */
import type { JsonObject, JsonValue } from "@bunnery/contract";

/** How deep {@link isJsonValue} looks before it calls a value not JSON (a cycle, or nesting no parser produces). */
const MAX_DEPTH = 64;

/**
 * Whether a value is JSON: a string, a finite number, a boolean, `null`, an
 * array of JSON, or a plain object (its prototype `Object.prototype` or
 * `null`) of JSON.
 */
export function isJsonValue(value: unknown): value is JsonValue {
  return isJsonAt(value, 0);
}

/** Whether a value is a plain object of JSON values. */
export function isJsonObject(value: unknown): value is JsonObject {
  return isPlain(value) && membersAreJson(value, 0);
}

/** {@link isJsonValue} at `depth`. */
function isJsonAt(value: unknown, depth: number): value is JsonValue {
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      if (value === null) return true;
      if (depth >= MAX_DEPTH) return false;
      if (Array.isArray(value))
        return value.every((item) => isJsonAt(item, depth + 1));
      return isPlain(value) && membersAreJson(value, depth);
    default:
      return false;
  }
}

/** Whether a value is a plain object: not `null`, not an array, its prototype `Object.prototype` or `null`. */
function isPlain(value: unknown): value is object {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const proto = Reflect.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Whether every own enumerable member of `value` is JSON. */
function membersAreJson(value: object, depth: number): boolean {
  for (const member of Object.values(value))
    if (!isJsonAt(member, depth + 1)) return false;
  return true;
}
