/**
 * Postgres array parameters, written as the array literal's text.
 *
 * Bun 1.4.2, the oldest Bun this package supports, sends a JavaScript array
 * given to `sql.unsafe()` as bare comma-separated text (`a,b`), which the
 * server refuses, or reads as other values when an element looks like a
 * literal itself. Upstream: https://github.com/oven-sh/bun/issues/39878, a
 * duplicate of https://github.com/oven-sh/bun/issues/29551 (both closed). Text
 * already in the literal's form is sent as is by every version.
 */

// Remove this module, passing the arrays themselves again, once `engines.bun`
// starts at a stable release where
// docs/bun-bugs/sql-unsafe-array-parameter-bare-csv.ts exits 0.

/**
 * A `text[]` parameter for `sql.unsafe()`: `["a", 'b"c']` is `{"a","b\"c"}`.
 * Every element is quoted, so commas, braces, spaces, the empty string and
 * the word `NULL` are plain text; `"` and `\` are the two characters a quoted
 * element escapes. `null` is the unquoted `NULL`. Cast the placeholder
 * (`$1::text[]`): the literal is text on the wire.
 */
export function pgTextArray(
  /** The elements; Postgres text cannot hold a NUL character, so one that does is refused by the server. */
  values: readonly (string | null)[],
): string {
  const elements = values.map((value) =>
    value === null ? "NULL" : `"${value.replace(/["\\]/g, "\\$&")}"`,
  );
  return `{${elements.join(",")}}`;
}
