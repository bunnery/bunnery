import type { JsonValue } from "@bunnery/common/contract";
import { parseJson, readError } from "@bunnery/common/contract";
import { Buffer } from "node:buffer";
import { SerializationError } from "./errors";

/**
 * JSON helpers for values that cross a process, worker or storage boundary.
 *
 * Everything this package persists or sends is JSON: driver columns, Redis
 * strings, IPC messages. These helpers make the boundary explicit — a value
 * is checked (and bounded) where it enters, not where it is finally read.
 */

/**
 * Parses JSON, returning `fallback` instead of throwing on malformed input,
 * an empty string or no text at all. The parsed value is answered as the
 * JSON it is; read it into a narrower shape where one is needed.
 */
export function safeJsonParse<TFallback>(
  text: string | null | undefined,
  fallback: TFallback,
): JsonValue | TFallback {
  if (typeof text !== "string" || text.length === 0) {
    return fallback;
  }

  try {
    return parseJson(text);
  } catch {
    return fallback;
  }
}

/**
 * Round-trips `value` through JSON, raising {@link SerializationError} with
 * the offending field named rather than letting a `TypeError` about a
 * `BigInt` or a cycle surface from somewhere deep in a driver.
 *
 * Answers the copy as the JSON it is: `undefined` when the value has no JSON
 * form (`undefined` itself, a function), as `JSON.stringify` answers.
 */
export function assertJsonSafe<T>(
  value: T,
  what: string,
): JsonValue | undefined {
  try {
    return toJson(value);
  } catch (error) {
    throw new SerializationError(what, readError(error));
  }
}

/**
 * What JSON makes of `value`: a copy through `JSON.stringify` and
 * `JSON.parse`, or `undefined` when it has no JSON form. Throws what
 * `JSON.stringify` throws (a `BigInt`, a cycle).
 */
export function toJson<T>(value: T): JsonValue | undefined {
  const json = JSON.stringify(value);
  return json === undefined ? undefined : parseJson(json);
}

/**
 * Serialises `value`, replacing it with a truncation marker when the result
 * exceeds `maxBytes`. Used for anything stored unbounded-by-nature — a run
 * result, a log payload — so one enormous value cannot bloat a state record.
 *
 * `maxBytes <= 0` means no limit.
 */
export function stringifyBounded<TValue>(
  value: TValue,
  maxBytes: number,
): string {
  let json: string;
  try {
    json = JSON.stringify(value) ?? "null";
  } catch {
    json = JSON.stringify({
      __unserializable: true,
      preview: String(value).slice(0, 200),
    });
  }

  if (!(maxBytes > 0) || Buffer.byteLength(json, "utf8") <= maxBytes) {
    return json;
  }

  return JSON.stringify({
    __truncated: true,
    bytes: Buffer.byteLength(json, "utf8"),
    preview: json.slice(0, Math.max(0, maxBytes - 64)),
  });
}
