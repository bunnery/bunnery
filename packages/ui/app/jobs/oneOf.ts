/**
 * Whether `value` is one of `list`'s members: a type guard over a closed
 * list of names (states, actions, streams), so a caller needs no cast.
 */
export function isOneOf<const T extends string>(
  list: readonly T[],
  value: string | null | undefined,
): value is T {
  return list.some((item) => item === value);
}

/**
 * `table`'s own value for `key`, or `undefined` when `key` is not one of its
 * names (a newer server's value this build has no words for). Inherited
 * names (`toString`) are never read.
 */
export function ownValue<V>(
  table: Readonly<Record<string, V>>,
  key: string,
): V | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}
