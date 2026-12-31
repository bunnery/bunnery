/**
 * The JSON types: what `JSON.parse` can produce, and so what a JSON body, a
 * JSON Schema document or a frame decoded from JSON is. Types only, with no
 * import, so every package (and a browser bundle) can name them;
 * @bunnery/common re-exports them unchanged.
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
