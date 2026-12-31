import type { JsonObject, JsonValue } from "@bunnery/common/contract";

/**
 * A value the SQL driver binds to a placeholder: what Bun's SQL client takes
 * as a parameter. A JSON column's value is bound as its text (`jsonIn`), or
 * on Postgres as a document the client encodes.
 */
export type SqlParam =
  | string
  | number
  | bigint
  | boolean
  | null
  | Date
  | Uint8Array
  | JsonObject
  | JsonValue[];

/**
 * A column of a row Bun's SQL client returns: text, a number (a `bigint` for
 * a wide integer where the engine returns one), a boolean, `null`, a date,
 * bytes, or on Postgres and MySQL a JSON column already decoded.
 */
export type SqlCell =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Date
  | Uint8Array
  | JsonObject
  | JsonValue[];

/** A row as the client returns it: its columns by name. */
export type SqlRow = Record<string, SqlCell>;

/**
 * A JSON column's cell, for `jsonOut`: text on SQLite, the decoded value on
 * Postgres and MySQL. A cell that no JSON column holds (a `bigint`, a date,
 * bytes) reads as absent, so `jsonOut` answers its fallback for it.
 */
export function jsonCell(cell: SqlCell): JsonValue | undefined {
  return typeof cell === "bigint" ||
    cell instanceof Date ||
    cell instanceof Uint8Array
    ? undefined
    : cell;
}

/** Appends a value to a statement's parameters and returns its placeholder. */
export type SqlBind = (value: SqlParam) => string;

/**
 * One member of a job document the bulk insert serialises once and expands
 * into rows on the server: a column's value, or a JSON column's value as
 * `jsonEmbed` gives it (an object, an array, or text in its envelope).
 */
export type SqlDocumentCell =
  string | number | bigint | boolean | null | undefined | object;

/**
 * A cell as text: a string as it is, a number, bigint or boolean in its plain
 * spelling, a date in ISO 8601, bytes decoded as UTF-8, a JSON document
 * serialised, and `null` or `undefined` as the empty string.
 */
export function cellText(cell: SqlCell): string {
  if (cell === null || cell === undefined) {
    return "";
  }
  switch (typeof cell) {
    case "string":
      return cell;
    case "number":
    case "bigint":
    case "boolean":
      return String(cell);
    default:
      if (cell instanceof Date) {
        return cell.toISOString();
      }
      if (cell instanceof Uint8Array) {
        return new TextDecoder().decode(cell);
      }
      return JSON.stringify(cell);
  }
}
