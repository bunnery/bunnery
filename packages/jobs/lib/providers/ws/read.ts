/**
 * `wsExecute`'s readers: options as their fields, an executor's JSON answer, and event data as the value it is.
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

/**
 * Reads what `JSON.parse` made of a platform's answer as JSON, member by
 * member; `undefined` for `undefined`, or for anything that is not JSON.
 */
export function readAnswer(value: unknown): JsonValue | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    const list: JsonValue[] = [];
    for (const item of value) {
      const read = readAnswer(item);
      if (read === undefined) {
        return undefined;
      }
      list.push(read);
    }
    return list;
  }
  if (typeof value === "object") {
    const object: { [key: string]: JsonValue } = {};
    for (const key of Object.keys(value)) {
      const read = readAnswer(Reflect.get(value, key));
      if (read === undefined) {
        return undefined;
      }
      object[key] = read;
    }
    return object;
  }
  return undefined;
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

/** A JSON string; `undefined` for anything else. */
export function text(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** An abort signal's reason as the error a session rejects with: itself when it is one. */
export function readAbortReason(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}
