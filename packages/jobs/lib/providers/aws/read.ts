/**
 * The AWS providers' readers: options as their fields, and an answer's JSON read member by member.
 */
import type { JsonValue, LogValue } from "@bunnery/common";

/** An options object's own fields, each as the value it holds. */
export type Fields = Readonly<Record<string, LogValue>>;

/** A value from outside (an option, an event's data, an abort reason) as the value it is. */
export function readLogValue(value: unknown): LogValue {
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
    case "bigint":
    case "symbol":
    case "object":
    case "function":
      return value;
    default:
      return undefined;
  }
}

/** Reads an object's own enumerable fields; `undefined` for anything that is not an object. */
export function readFields(value: unknown): Fields | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const fields: Record<string, LogValue> = {};
  for (const key of Object.keys(value)) {
    fields[key] = readLogValue(Reflect.get(value, key));
  }
  return fields;
}

/** A list whose every item is a string, copied; `undefined` for anything else. */
export function readStrings(value: unknown): string[] | undefined {
  return Array.isArray(value) &&
    value.every((item): item is string => typeof item === "string")
    ? [...value]
    : undefined;
}

/** A JSON object's member; `undefined` when `value` is not an object or lacks it. */
export function member(
  value: JsonValue | undefined,
  key: string,
): JsonValue | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value[key]
    : undefined;
}

/** A JSON array's items; `[]` for anything else. */
export function items(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

/** A JSON string; `undefined` for anything else. */
export function text(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}
