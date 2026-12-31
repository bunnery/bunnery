import type { JsonObject, JsonValue } from "@bunnery/common/contract";

/**
 * A copy of `value` that shares no object or array with it, for a value that
 * is **already plain JSON**: one `jsonClone` or `JSON.parse` made. It gives
 * what `jsonClone` gives, without writing the text and parsing it again: on
 * plain JSON, `structuredClone` copies each array and object and keeps a
 * `__proto__` key as data, as `JSON.parse` does. Anything else (a `Date`, a
 * class instance, `undefined` in an object) needs `jsonClone`, which turns it
 * into JSON.
 */
export function copyJson<T>(value: T): T {
  return typeof value === "object" && value !== null
    ? structuredClone(value)
    : value;
}

/**
 * Reads a value from outside the program (a decoded document, a parsed
 * column) as JSON, checking every member: arrays and plain objects are
 * walked, and anything that is not JSON (a function, a `bigint`, a symbol,
 * `undefined`, a number that is not finite) is refused with a `TypeError`
 * naming where it was.
 */
export function readJsonValue(value: unknown, at = "value"): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${at} is not JSON: ${String(value)}`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (let i = 0; i < value.length; i++) {
      items.push(readJsonValue(value[i], `${at}[${i}]`));
    }
    return items;
  }
  if (typeof value === "object") {
    const object: JsonObject = {};
    for (const [key, member] of Object.entries(value)) {
      object[key] = readJsonValue(member, `${at}.${key}`);
    }
    return object;
  }
  throw new TypeError(`${at} is not JSON: a ${typeof value}`);
}

/**
 * {@link readJsonValue} for a value that must be a JSON object: anything else
 * (an array, a primitive, `null`) is refused with a `TypeError`.
 */
export function readJsonObject(value: unknown, at = "value"): JsonObject {
  const read = readJsonValue(value, at);
  if (typeof read !== "object" || read === null || Array.isArray(read)) {
    throw new TypeError(`${at} is not a JSON object`);
  }
  return read;
}
