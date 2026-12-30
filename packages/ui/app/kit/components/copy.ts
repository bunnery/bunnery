/**
 * Clipboard and JSON-serialisation helpers shared by {@link CopyButton} and
 * {@link JsonView}.
 */
import type { JsonObject, JsonValue } from "@bunnery/contract";

/** How long a {@link CopyButton}'s "Copied" / "Copy failed" feedback shows, in ms. */
export const COPY_FEEDBACK_MS = 1_500;

/**
 * Writes `text` to the clipboard. Resolves `false` instead of throwing when
 * the Clipboard API is missing (an insecure origin, an old browser) or the
 * write is refused (no permission, the document not focused).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      return false;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** What {@link toJsonSafe} puts where a reference points back at an ancestor. */
export const CIRCULAR_MARKER = "[Circular]";

/**
 * `T` as a list, where it is one: a list of `T`'s members, or, for a value
 * whose type says nothing, a list of values that say nothing either.
 */
export type ListOf<T> = unknown extends T
  ? T & readonly unknown[]
  : Extract<T, readonly unknown[]>;

/** Whether `value` is an array, typed as the list `T` holds. */
export function isList<T>(value: T): value is ListOf<T> {
  return Array.isArray(value);
}

/** Any value at all: what a `toJSON` method may answer. */
type AnyValue =
  string | number | boolean | bigint | symbol | null | undefined | object;

/** Whether `value` has a `toJSON` method (a `Date`, a `URL`). */
function hasToJson<T extends object>(
  value: T,
): value is T & { toJSON: () => AnyValue } {
  return "toJSON" in value && typeof value.toJSON === "function";
}

/**
 * A JSON-safe copy of any value: circular references become
 * {@link CIRCULAR_MARKER} (a shared, non-circular reference is kept), a
 * `bigint` becomes its decimal string, `undefined` inside an array becomes
 * `null` (as `JSON.stringify` would), functions and symbols are dropped from
 * objects, and anything with `toJSON` (a `Date`) is serialised through it.
 * A bare `undefined`, function or symbol answers `undefined`.
 *
 * The guard is a `WeakSet` of the objects on the current path: added on the
 * way down, deleted on the way back up, so it flags cycles and nothing else.
 */
export function toJsonSafe<TValue>(value: TValue): JsonValue | undefined {
  const path = new WeakSet<object>();
  // A function, not a generic arrow: `<T>(` reads as JSX to a TSX scanner.
  function walk<T>(current: T): JsonValue | undefined {
    if (typeof current === "bigint") {
      return current.toString();
    }
    if (
      typeof current === "string" ||
      typeof current === "number" ||
      typeof current === "boolean"
    ) {
      return current;
    }
    if (current === null) {
      return null;
    }
    if (typeof current !== "object") {
      // undefined, a function or a symbol
      return undefined;
    }
    if (path.has(current)) {
      return CIRCULAR_MARKER;
    }
    if (hasToJson(current)) {
      return walk(current.toJSON());
    }
    path.add(current);
    try {
      if (isList(current)) {
        return current.map((item) => {
          const safe = walk(item);
          return safe === undefined ? null : safe;
        });
      }
      const out: JsonObject = {};
      for (const key in current) {
        if (!Object.hasOwn(current, key)) continue;
        const safe = walk(current[key]);
        if (safe !== undefined) {
          out[key] = safe;
        }
      }
      return out;
    } finally {
      path.delete(current);
    }
  }
  return walk(value);
}

/**
 * `JSON.stringify` that never throws: circular input and bigints are handled
 * by {@link toJsonSafe}, and a bare `undefined` becomes the text `undefined`.
 */
export function safeStringify<TValue>(value: TValue, indent = 2): string {
  const safe = toJsonSafe(value);
  return safe === undefined ? "undefined" : JSON.stringify(safe, null, indent);
}
