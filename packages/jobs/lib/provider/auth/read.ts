/**
 * Readers for the JSON a token endpoint or a credentials file holds. Each
 * takes what `JSON.parse` or `Response.json()` gave and returns a typed
 * value, or `undefined` when it is missing or of another type, so nothing
 * read from outside is trusted for its shape.
 */

/** A value as a string, when it is one. */
export function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A value as a finite number, when it is one. */
export function readFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** A value as an object, when it is one that is not an array. */
export function readObject(value: unknown): object | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}

/** An object's own field, read by `read`; `undefined` when the value is not an object. */
export function readField<T>(
  value: unknown,
  key: string,
  read: (field: unknown) => T | undefined,
): T | undefined {
  const object = readObject(value);
  return object === undefined || !Object.hasOwn(object, key)
    ? undefined
    : read(Reflect.get(object, key));
}

/** An error's message, or the value as text when something else was thrown. */
export function readMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
