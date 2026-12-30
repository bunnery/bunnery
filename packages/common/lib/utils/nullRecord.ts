/**
 * A new record with no keys of its own, on the prototype given (none by
 * default): what the parsers build their answers in, so a key such as
 * `constructor` or `__proto__` is plain data. Internal: no public entry
 * re-exports it.
 */
export function nullRecord<V>(proto: object | null = null): Record<string, V> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- Object.create is declared to return any: a record with no keys of its own, on the prototype given
  return Object.create(proto);
}

/**
 * A new object of the shape `T` with none of its keys set and no prototype:
 * `res.locals` before anything writes to it. Every key reads `undefined`
 * until set, which is what `Partial<T>` says.
 */
export function nullObject<T extends object>(): Partial<T> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- Object.create is declared to return any: a record with no keys of its own, on the prototype given
  return Object.create(null);
}
