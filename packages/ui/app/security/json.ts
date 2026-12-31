/**
 * Small readers of JSON the security app receives (a problem's body, a
 * stored document, a pasted file): each narrows a {@link JsonValue} without
 * a cast, so a value read from outside is typed by what it holds.
 */
import type { JsonObject, JsonValue } from "@bunnery/contract";

/** `value` when it is a JSON object (not an array, not `null`), else `undefined`. */
export function objectOf(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}

/** `value` when it is an array of strings, else `undefined`. */
export function stringsOf(value: JsonValue | undefined): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strings: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    strings.push(item);
  }
  return strings;
}

/** `value` when it is a string, else `undefined`. */
export function stringOf(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** `value` when it is a finite number, else `undefined`. */
export function numberOf(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** `value` when it is one of `values`, else `undefined`. */
export function oneOf<TValue extends string | number>(
  values: readonly TValue[],
  value: JsonValue | undefined,
): TValue | undefined {
  return values.find((item) => item === value);
}

/** `value` when it is an object of strings (a service's labels), else `undefined`. */
export function stringRecordOf(
  value: JsonValue | undefined,
): Record<string, string> | undefined {
  const object = objectOf(value);
  if (object === undefined) return undefined;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(object)) {
    if (typeof item !== "string") return undefined;
    out[key] = item;
  }
  return out;
}
