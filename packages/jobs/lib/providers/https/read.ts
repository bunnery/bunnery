/**
 * `httpsExecute`'s reader: options as their fields.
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
