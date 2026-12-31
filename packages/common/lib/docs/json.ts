/**
 * Reading values as the JSON a document holds: what a converter, a raw JSON
 * Schema or an option hands the generators, before it is placed in a
 * document. Internal.
 */
import type { JsonObject, JsonValue } from "@bunnery/contract/lib/json";
import type { Unchecked } from "../utils/unchecked";

/**
 * Whether `value` is a JSON object: not `null`, not an array.
 *
 * @param value A JSON value, or nothing.
 * @internal
 */
export function isJsonObject(
  value: JsonValue | undefined,
): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The strings of a JSON list, in order; `[]` for anything else.
 *
 * @param value A JSON value, or nothing.
 * @internal
 */
export function stringsOf(value: JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * Whether `value` is a plain object: a literal, or one with a null prototype.
 *
 * @param value Anything.
 * @internal
 */
export function isPlainObject(value: Unchecked): value is object {
  if (typeof value !== "object" || value === null) return false;
  const proto = Reflect.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Whether `value` is JSON already, every node of it (a shared node, or a cycle, checked once): then it is used as it is. */
function isJsonTree(value: Unchecked, seen: Set<object>): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (seen.has(value)) return true;
  seen.add(value);
  if (Array.isArray(value)) {
    const items: readonly Unchecked[] = value;
    return items.every((item) => isJsonTree(item, seen));
  }
  if (!isPlainObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (!isJsonTree(Reflect.get(value, key), seen)) return false;
  }
  return true;
}

/** Copies `value` as `JSON.stringify` would write it, one copy per object (`seen`), so a shared node stays shared. */
function copyJson(
  value: Unchecked,
  seen: Map<object, JsonValue>,
  inArray: boolean,
): JsonValue | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "object") {
    // A function, a symbol, `undefined` or a BigInt: left out of an object,
    // `null` in a list, as JSON writes them (a BigInt is never one of them).
    return inArray ? null : undefined;
  }
  const known = seen.get(value);
  if (known !== undefined) return known;
  const toJSON: Unchecked =
    "toJSON" in value ? Reflect.get(value, "toJSON") : undefined;
  if (typeof toJSON === "function") {
    const written: Unchecked = Reflect.apply(toJSON, value, []);
    return copyJson(written, seen, inArray);
  }
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    seen.set(value, items);
    for (const item of value) items.push(copyJson(item, seen, true) ?? null);
    return items;
  }
  const members: JsonObject = {};
  seen.set(value, members);
  for (const key of Object.keys(value)) {
    const member = copyJson(Reflect.get(value, key), seen, false);
    if (member !== undefined) members[key] = member;
  }
  return members;
}

/**
 * `value` as the JSON object a document holds: itself when it is JSON
 * already (so its identity, which component dedup reads, is kept), else
 * copied as `JSON.stringify` would write it (an `undefined` member left out, a `Date` as its string),
 * a node shared within it staying shared; `undefined` when it is not a plain
 * object (`null`, an array, a primitive, a class instance). A cycle is copied as a cycle, which
 * the document's serialisation refuses, as it did before.
 *
 * @param value What a converter returned, or a raw JSON Schema.
 * @internal
 */
export function readJsonObject(value: Unchecked): JsonObject | undefined {
  if (!isPlainObject(value)) return undefined;
  if (isJsonTree(value, new Set()) && isJsonObject(value)) return value;
  const copy = copyJson(value, new Map(), false);
  return isJsonObject(copy) ? copy : undefined;
}

/**
 * `value` as the JSON a document holds, copied as {@link readJsonObject}
 * copies an object; `undefined` for a value JSON leaves out.
 *
 * @param value An option's value bound for the document.
 * @internal
 */
export function readJsonValue(value: Unchecked): JsonValue | undefined {
  return copyJson(value, new Map(), false);
}
