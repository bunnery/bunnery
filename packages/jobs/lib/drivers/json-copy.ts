import { jsonClone } from "@bunnery/common";

/**
 * How deep {@link copyJson} walks by itself. Deeper values go through
 * `jsonClone`, whose native walk does not use the JavaScript stack.
 */
const MAX_DEPTH = 100;

/** Copies one object or array and everything under it. */
function copyNested(value: object, depth: number): object {
  if (depth > MAX_DEPTH) {
    return jsonClone<object, object>(value);
  }
  if (Array.isArray(value)) {
    const items = value.slice() as unknown[];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (typeof item === "object" && item !== null) {
        items[i] = copyNested(item, depth + 1);
      }
    }
    return items;
  }
  // The spread defines each key as the copy's own, `__proto__` included, so
  // the assignment below replaces that value and never sets a prototype.
  const copy = { ...value } as Record<string, unknown>;
  for (const key in copy) {
    const item = copy[key];
    if (typeof item === "object" && item !== null && Object.hasOwn(copy, key)) {
      copy[key] = copyNested(item, depth + 1);
    }
  }
  return copy;
}

/**
 * A copy of `value` that shares no object or array with it, for a value that
 * is **already plain JSON**: one `jsonClone` or `JSON.parse` made. It gives
 * what `jsonClone` gives, without writing the text and parsing it again.
 * Anything else (a `Date`, a class instance, `undefined` in an object) needs
 * `jsonClone`, which turns it into JSON.
 */
export function copyJson<T>(value: T): T {
  return typeof value === "object" && value !== null
    ? (copyNested(value, 0) as T)
    : value;
}
