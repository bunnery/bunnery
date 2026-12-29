/**
 * Readers for what Azure Resource Manager answers and what an application passes as
 * options. Each takes a value of no known shape and returns a typed one, or
 * `undefined` when it is missing or of another type, so nothing read from
 * outside is trusted for its shape.
 */

/** A JSON value as a request body is written. */
export type JsonBody =
  | string
  | number
  | boolean
  | null
  | readonly JsonBody[]
  | { readonly [key: string]: JsonBody };

/** A value as a string, when it is one. */
export function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A value as a number, when it is one. */
export function readNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** A value as an object, when it is one that is not an array. */
export function readObject(value: unknown): object | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}

/** A value read as itself: for an option whose checks come after. */
export function readAny<T>(value: T): T {
  return value;
}

/** An object's field, read by `read`; `undefined` when the value is not an object or lacks it. */
export function readField<T>(
  value: unknown,
  key: string,
  read: (field: unknown) => T | undefined,
): T | undefined {
  const object = readObject(value);
  return object === undefined ? undefined : read(Reflect.get(object, key));
}

/** A nested field, by the keys leading to it, read by `read`. */
export function readPath<T>(
  value: unknown,
  keys: readonly string[],
  read: (field: unknown) => T | undefined,
): T | undefined {
  let at = readObject(value);
  for (const key of keys.slice(0, -1)) {
    at = at === undefined ? undefined : readObject(Reflect.get(at, key));
  }
  const last = keys.at(-1);
  return at === undefined || last === undefined
    ? undefined
    : read(Reflect.get(at, last));
}

/** An array's items that `read` accepts, in order; empty when the value is not an array. */
export function readList<T>(
  value: unknown,
  read: (item: unknown) => T | undefined,
): T[] {
  if (!Array.isArray(value)) return [];
  const items: T[] = [];
  for (const item of value) {
    const one = read(item);
    if (one !== undefined) items.push(one);
  }
  return items;
}

/** A JSON object, each field a JSON value. */
export interface JsonObject {
  readonly [key: string]: JsonBody;
}

/** A value as a JSON value, when it is one all the way down. */
export function readJson(value: unknown): JsonBody | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    const items: JsonBody[] = [];
    for (const item of value) {
      const one = readJson(item);
      if (one === undefined) return undefined;
      items.push(one);
    }
    return items;
  }
  return readJsonObject(value);
}

/** A value as a JSON object, when it is one all the way down. */
export function readJsonObject(value: unknown): JsonObject | undefined {
  const object = readObject(value);
  if (object === undefined) return undefined;
  const copy: Record<string, JsonBody> = {};
  for (const key of Object.keys(object)) {
    const one = readJson(Reflect.get(object, key));
    if (one === undefined) return undefined;
    copy[key] = one;
  }
  return copy;
}
