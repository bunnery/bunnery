/**
 * Readers for the options an application passes. Each takes a value of no
 * known shape and returns a typed one, or `undefined` when it is missing or
 * of another type, so nothing given is trusted for its shape.
 */

/** A value as a string, when it is one. */
export function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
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

/** Every item of an array, each read by `read`, at its own index; `undefined` when the value is not an array. */
export function readEach<T>(
  value: unknown,
  read: (item: unknown) => T,
): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: T[] = [];
  for (const item of value) items.push(read(item));
  return items;
}
