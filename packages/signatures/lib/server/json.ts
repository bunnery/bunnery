/** The JSON a compact JWS's parts hold, read from `JSON.parse`. */

/** A value `JSON.parse` can produce. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A JSON object: a JWS header or its claims. */
export interface JsonObject {
  /** A member: any JSON value. */
  [key: string]: JsonValue;
}

/** Whether `value` is a JSON value, every member checked. */
function isJson(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return true;
  if (Array.isArray(value)) return value.every((item) => isJson(item));
  return isJsonObject(value);
}

/**
 * Whether `value` is a JSON object (not an array), every member checked: what
 * `JSON.parse` returns for an object. The value is checked in place and not
 * copied, so a `"__proto__"` member stays a member.
 */
export function isJsonObject(value: unknown): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  for (const member of Object.values(value)) if (!isJson(member)) return false;
  return true;
}
