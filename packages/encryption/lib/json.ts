/**
 * The JSON a message holds: a value's or a head's, both sides. Types and
 * one typed binding, with no import, so a browser bundle can carry them.
 */

/** A value `JSON.parse` can produce. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A JSON object: a head's fields. */
export interface JsonObject {
  /** A member: any JSON value. */
  [key: string]: JsonValue;
}

/**
 * `JSON.parse`, typed by what it returns: always a JSON value, since it
 * takes no reviver here. Its own declaration says `any`.
 */
export const parseJson: (text: string) => JsonValue = JSON.parse;

/**
 * Any JavaScript value, spelled out: what a member of an object from outside
 * may hold before it is checked.
 */
export type Value =
  object | string | number | bigint | boolean | symbol | null | undefined;
