import type { JsonObject } from "@bunnery/common/contract";
import { isJsonObject, readJsonClone } from "../remote/json";

/**
 * Records built key by key: a record keyed by a list of names, or a record's
 * values mapped, typed by their keys.
 */

/**
 * The record with a value for each of `names`.
 *
 * @param names The record's keys.
 * @param value The value of each key.
 */
export function recordFrom<const TName extends string, V>(
  names: Iterable<TName>,
  value: (name: TName) => V,
): Record<TName, V> {
  const out: Partial<Record<TName, V>> = {};
  for (const name of names) {
    out[name] = value(name);
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a record filled key by key from `names`: the loop sets every name in TName
  return out as Record<TName, V>;
}

/**
 * `record` with each of its own values mapped.
 *
 * @param record The record to map.
 * @param map The new value of each key.
 */
export function mapRecord<K extends string, V, R>(
  record: Readonly<Record<K, V>>,
  map: (value: V, key: K) => R,
): Record<K, R> {
  return recordFrom(ownKeys(record), (key) => map(record[key], key));
}

/** A record's own keys, typed as its keys. */
function* ownKeys<K extends string, V>(
  record: Readonly<Record<K, V>>,
): Generator<K> {
  for (const key in record) {
    if (Object.hasOwn(record, key)) {
      yield key;
    }
  }
}

/**
 * Copies each of `keys` from `source` to `target` when the source has it
 * (and `keep`, when given, accepts it), so an absent field stays absent.
 */
export function copyPresent<TSource, K extends keyof TSource>(
  target: { [P in K]?: TSource[P] },
  source: TSource,
  keys: readonly K[],
  keep?: (value: TSource[K]) => boolean,
): void {
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && (keep === undefined || keep(value))) {
      target[key] = value;
    }
  }
}

/**
 * `Array.isArray` for a value typed as a read-only list or something else:
 * narrows to the list, where `Array.isArray` alone loses its item type.
 */
export function isList<TItem, TOther>(
  value: readonly TItem[] | TOther,
): value is readonly TItem[] {
  return Array.isArray(value);
}

/**
 * A value as the JSON object `JSON.stringify` writes of it (a `Date` as its
 * ISO string, a function left out), or `{}` when it is not one.
 */
export function jsonObjectOf<TValue>(value: TValue): JsonObject {
  const json = readJsonClone(value);
  return isJsonObject(json) ? json : {};
}
