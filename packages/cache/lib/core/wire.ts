/**
 * Readers for what the drivers get back from outside the program: JSON they
 * stored themselves (bus messages, tag stamps, lock bodies, tag lists) and
 * the codes on what a client library threw. Each checks the shape it
 * answers, so a value that is not one reads as `undefined` instead of being
 * trusted.
 *
 * Internal: not exported from the package.
 */
import { isArray, parseJson } from "@bunnery/common";

import type { BusMessage } from "./types";

/** The bus message types this version knows. */
const BUS_TYPES = ["set", "delete", "invalidate-tags", "clear"] as const;

/** Whether `value` is one of {@link BUS_TYPES}. */
function isBusType(value: string): value is BusMessage["type"] {
  return BUS_TYPES.some((type) => type === value);
}

/** `value` when it is an array of strings (a copy), else `undefined`. */
export function readStringArray(value: unknown): string[] | undefined {
  if (!isArray(value)) {
    return undefined;
  }
  const strings: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      return undefined;
    }
    strings.push(item);
  }
  return strings;
}

/** A finite number, or `undefined`. */
function finiteOf<TValue>(value: TValue): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * A bus message as a driver reads it back from the wire: its type one this
 * version knows, its namespace a string, `at` a finite number, and `keys`,
 * `tags` and `origin` well typed when present. Anything else is
 * `undefined`: a message this version cannot read, which a subscriber
 * reports as a gap (every L1 copy dropped), the one safe reading.
 */
export function readBusMessage(value: unknown): BusMessage | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const type = "type" in value ? value.type : undefined;
  const namespace = "namespace" in value ? value.namespace : undefined;
  const at = finiteOf("at" in value ? value.at : undefined);
  if (
    typeof type !== "string" ||
    !isBusType(type) ||
    typeof namespace !== "string" ||
    at === undefined
  ) {
    return undefined;
  }
  const message: BusMessage = { type, namespace, at };
  if ("keys" in value && value.keys !== undefined) {
    const keys = readStringArray(value.keys);
    if (keys === undefined) {
      return undefined;
    }
    message.keys = keys;
  }
  if ("tags" in value && value.tags !== undefined) {
    const tags = readStringArray(value.tags);
    if (tags === undefined) {
      return undefined;
    }
    message.tags = tags;
  }
  if ("origin" in value && value.origin !== undefined) {
    if (typeof value.origin !== "string") {
      return undefined;
    }
    message.origin = value.origin;
  }
  return message;
}

/**
 * Hands one bus payload, as text, to a subscriber: a payload that is not
 * JSON is not ours and is skipped; JSON that is not a message this version
 * can read ({@link readBusMessage}) is reported as a gap, so every L1 copy
 * is dropped, as a message the core cannot apply always was.
 */
export function deliverBusText(
  text: string,
  onMessage: (message: BusMessage) => void,
  onGap: () => void,
): void {
  let message: BusMessage | undefined;
  try {
    message = readBusMessage(parseJson(text));
  } catch {
    return;
  }
  if (message === undefined) {
    onGap();
  } else {
    onMessage(message);
  }
}

/** As {@link deliverBusText}, for a value already parsed (a document field). */
export function deliverBusValue<TValue>(
  value: TValue,
  onMessage: (message: BusMessage) => void,
  onGap: () => void,
): void {
  const message = readBusMessage(value);
  if (message === undefined) {
    onGap();
  } else {
    onMessage(message);
  }
}

/** A tag stamp's body read back from JSON (`at`, when the tag was invalidated, and `until`, when the stamp lapses, epoch ms), or `undefined` when it is not one. */
export function readStampBody(
  value: unknown,
): { at: number; until: number } | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const at = finiteOf("at" in value ? value.at : undefined);
  const until = finiteOf("until" in value ? value.until : undefined);
  return at === undefined || until === undefined ? undefined : { at, until };
}

/** A lock body read back from JSON (`owner`, who holds it, and `expiresAt`, epoch ms), or `undefined` when it is not one. */
export function readLockBody(
  value: unknown,
): { owner: string; expiresAt: number } | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const owner = "owner" in value ? value.owner : undefined;
  const expiresAt = finiteOf(
    "expiresAt" in value ? value.expiresAt : undefined,
  );
  return typeof owner !== "string" || expiresAt === undefined
    ? undefined
    : { owner, expiresAt };
}

/**
 * A stored tag list, a JSON array of strings. Throws a `SyntaxError` when
 * the text is not JSON and a `TypeError` when it is not such an array, so a
 * damaged row fails its read as it always did instead of losing its tags.
 */
export function parseTags(text: string): string[] {
  const tags = readStringArray(parseJson(text));
  if (tags === undefined) {
    throw new TypeError("a stored tag list is not an array of strings");
  }
  return tags;
}

/**
 * The `code` a thrown value carries, when it is a string or a number:
 * Node-style system errors (`EEXIST`), client libraries' codes, SQLite's
 * `SQLITE_BUSY`. Generic per call: the value is only looked at.
 */
export function errorCode<TError>(error: TError): string | number | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = error.code;
  return typeof code === "string" || typeof code === "number"
    ? code
    : undefined;
}
