/**
 * The JSON types: what `JSON.parse` can produce, and so what a JSON body, a
 * JSON Schema document or a frame decoded from JSON is, and {@link parseJson},
 * `JSON.parse` typed by them. No import, so every package (and a browser
 * bundle) can use them; @bunnery/common re-exports them unchanged.
 */

/** A value `JSON.parse` can produce: what survives a JSON round trip. */
export type JsonPrimitive = string | number | boolean | null;

/** Any JSON document — a primitive, an array of them, or an object of them. */
export type JsonValue =
  JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

/**
 * A JSON object: string keys, each holding a {@link JsonValue}. What a JSON
 * Schema document, a problem's extensions or a parsed JSON body that must be
 * an object is.
 *
 * A value typed by an `interface` is not assignable to it, even when every
 * member is JSON: an interface has no implicit index signature. Declare such
 * a shape with `type`, or check the value with a reader.
 */
export interface JsonObject {
  /** A member: any JSON value. */
  [key: string]: JsonValue;
}

/**
 * A `JSON.parse` reviver that keeps the document JSON: called for each
 * member, innermost first, with `this` the object or array holding it, and
 * answering the value to keep. `value` is a leaf as parsed, or a container
 * whose members it already answered.
 */
export type JsonReviver = (
  this: object,
  key: string,
  value: JsonValue,
) => JsonValue;

/**
 * `JSON.parse`, typed by what it answers: a {@link JsonValue} rather than
 * `any`. It calls `JSON.parse` and nothing else, so it costs the same.
 *
 * @example
 * ```ts
 * import { parseJson } from "@bunnery/contract";
 *
 * const value = parseJson('{"n":1}'); // JsonValue
 * if (typeof value === "object" && value !== null && !Array.isArray(value)) {
 *   console.log(value.n); // 1
 * }
 * ```
 *
 * @param text The JSON text.
 * @param reviver Called for each member, as `JSON.parse`'s; it answers JSON.
 * @throws {SyntaxError} for text that is not JSON.
 */
export function parseJson(text: string, reviver?: JsonReviver): JsonValue {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- JSON.parse answers a JsonValue; its declaration says any
  return JSON.parse(text, reviver);
}
