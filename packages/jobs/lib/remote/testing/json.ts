/**
 * Readers for what a candidate answers. A conformance check reads bodies it
 * cannot trust, so it narrows each value it looks at instead of asserting a
 * shape: a member that is missing or of the wrong kind reads as `undefined`.
 * Internal to `./remote/testing`.
 */

/** A JSON value, as a candidate's answer parses to. */
export type Json = null | boolean | number | string | Json[] | JsonObject;

/** A JSON object: any member may be missing. */
export interface JsonObject {
  readonly [key: string]: Json | undefined;
}

/** Whether `value` is JSON: what `JSON.parse` returns, all the way down. */
export function isJson(value: unknown): value is Json {
  if (value === null) return true;
  switch (typeof value) {
    case "boolean":
    case "string":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      return Array.isArray(value)
        ? value.every(isJson)
        : Object.values(value).every(isJson);
    default:
      return false;
  }
}

/** `value` when it is JSON, else `undefined`. */
export function readJson(value: unknown): Json | undefined {
  return isJson(value) ? value : undefined;
}

/** Whether a JSON value is an object (not an array, not `null`). */
export function isJsonObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `value` when it is a JSON object, else `undefined`. */
export function readObject(value: unknown): JsonObject | undefined {
  const json = readJson(value);
  return isJsonObject(json) ? json : undefined;
}

/** `value[key]` when `value` is an object, else `undefined`. */
export function memberOf(
  value: Json | undefined,
  key: string,
): Json | undefined {
  return isJsonObject(value) ? value[key] : undefined;
}

/** `value` when it is an array, else none. */
export function itemsOf(value: Json | undefined): readonly Json[] {
  return Array.isArray(value) ? value : [];
}

/** `value` when it is a string, else `undefined`. */
export function stringOf(value: Json | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The objects in the array at `body[key]`: anything else is left out. */
export function objectsAt(
  body: Json | undefined,
  key: string,
): readonly JsonObject[] {
  return itemsOf(memberOf(body, key)).filter(isJsonObject);
}

/** `value` when it is a string, else `undefined`: for a member of an envelope the kit built. */
export function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
