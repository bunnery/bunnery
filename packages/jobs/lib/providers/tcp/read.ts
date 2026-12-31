/**
 * `tcpExecute`'s readers: options as their fields, and an abort reason as the value it is.
 */
import type { LogValue } from "@bunnery/common";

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

/** An abort signal's reason as the error a session rejects with: itself when it is one. */
export function readAbortReason(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}
