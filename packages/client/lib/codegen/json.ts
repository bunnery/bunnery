/**
 * The documents the generator reads, as values: JSON, where an object's
 * member may be absent (a document built in code can hold `undefined`).
 * {@link readDocument} turns what a caller hands in, or what a parser
 * returns, into one; the rest of the generator reads only these.
 */

/** A value in a document the generator reads. */
export type DocValue =
  string | number | boolean | null | DocValue[] | DocObject;

/** An object in a document the generator reads. */
export interface DocObject {
  [key: string]: DocValue | undefined;
}

/** Whether a document value is an object: not `null`, not an array. */
export function isDocObject(value: DocValue | undefined): value is DocObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a document value is a non-empty string. */
export function isText(value: DocValue | undefined): value is string {
  return typeof value === "string" && value !== "";
}

/** A document value's array, or `undefined` when it is not one. */
export function arrayOf(value: DocValue | undefined): DocValue[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

/**
 * `value` as a document: a copy holding its JSON values (a string, a finite
 * or other number, a boolean, `null`, arrays and plain objects of them).
 * Anything else (a function, a symbol, a `bigint`) is left out, as
 * `JSON.stringify` leaves it out of an object (in an array it becomes
 * `null`, as there). A part reached twice, recursion included, is copied
 * once and shared, so the copy has the original's shape.
 *
 * @param value What a caller handed in, or what a parser returned.
 */
export function readDocument(value: unknown): DocValue | undefined {
  const copies = new Map<object, DocValue>();
  const readValue = (item: unknown): DocValue | undefined => {
    if (
      item === null ||
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean"
    )
      return item;
    if (typeof item !== "object") return undefined;
    const known = copies.get(item);
    if (known !== undefined) return known;
    if (Array.isArray(item)) {
      const list: DocValue[] = [];
      copies.set(item, list);
      for (const element of item) list.push(readValue(element) ?? null);
      return list;
    }
    const object: { [key: string]: DocValue | undefined } = {};
    copies.set(item, object);
    for (const [key, member] of Object.entries(item)) {
      const read = readValue(member);
      if (read !== undefined) object[key] = read;
    }
    return object;
  };
  return readValue(value);
}
