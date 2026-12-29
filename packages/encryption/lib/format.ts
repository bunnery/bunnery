/**
 * The message format, shared by both halves and free of any cryptography:
 *
 * ```
 * message  "BX" | version 1 | suite | key id length | key id | enc | records
 * reply    "BX" | version 1 | 128 | response nonce | records
 * record   u32 length | ciphertext and tag
 * content  u16 length | JSON head | the body's bytes
 * ```
 *
 * The content is cut into records of at most {@link RECORD_BYTES}. Record `n`
 * is sealed under the base nonce XOR `n`, with one byte of associated data:
 * `1` for the last record and `0` for the others. So a record cannot be
 * changed, moved, repeated or left out, and a message cut short has no last
 * record. Integers are big-endian.
 *
 * A message's records are full, all but the last, and none is empty. A
 * reply's may be of any size, so that it can be sent as it is written: its
 * last record alone may be empty, and its head is whole in the first one.
 *
 * A WebSocket channel starts with a message too, its hello; what follows it is
 * in `channelFormat.ts`.
 */
import type { HelloHead } from "./channelFormat";
import type { JsonObject, JsonValue } from "./json";
import type { PurposeOptions } from "./types";
import { concat, u16, u32, utf8 } from "./bytes";
import { DecryptionError } from "./errors";
import { parseJson } from "./json";
import { isKeyId } from "./keys";

/** "BX". */
export const MAGIC_0 = 0x42;
/** See {@link MAGIC_0}. */
export const MAGIC_1 = 0x58;
/** The format's version. Bump it on any change a reader must know of. */
export const VERSION = 1;
/**
 * How a message's key is agreed. The rest of HPKE is the same for both:
 * HKDF-SHA256 and AES-256-GCM.
 */
export const SUITE = {
  /** DHKEM(X25519, HKDF-SHA256), for a browser without ML-KEM. */
  classic: 1,
  /** MLKEM768-X25519 (X-Wing): broken only by breaking both, so safe from a quantum computer. */
  hybrid: 2,
} as const;
/** One of {@link SUITE}'s numbers. */
export type Suite = (typeof SUITE)[keyof typeof SUITE];
/** The longest key id, in bytes; see `isKeyId()`. */
const MAX_KEY_ID = 32;
/** Where the key id starts. */
const KEY_ID_AT = 5;
/** AES-GCM's tag, in bytes. */
export const TAG_BYTES = 16;
/** AES-GCM's nonce, in bytes. */
export const NONCE_BYTES = 12;
/** The most plain bytes one record holds. */
export const RECORD_BYTES = 64 * 1024;
/** The label the key schedule is bound to; a change makes every stored value unreadable. */
const INFO_LABEL = "bunnery/encryption/1";
/** The longest `purpose` and `audience`, in characters. */
const MAX_TEXT = 256;

/** A reply's fourth byte, where a message has its suite. */
const REPLY_KIND = 128;
/** A reply's clear part before its nonce: "BX", the version and the kind. */
export const REPLY_PREFIX = [MAGIC_0, MAGIC_1, VERSION, REPLY_KIND] as const;
/** The random bytes that make each reply's key its own, and their number. */
export const REPLY_NONCE_BYTES = 32;
/** The context a reply's secret is exported under. */
export const REPLY_LABEL = "bunnery/encryption/1 response";
/** The media type of an encrypted request's body and of an encrypted reply. */
export const MEDIA_TYPE = "application/vnd.bunnery.encrypted";
/** The header that carries the message of a request, or the reply, without a body. */
export const MESSAGE_HEADER = "x-bunnery-encryption";
/** The statuses a reply has no body with, whatever the method. */
export const BODILESS: readonly number[] = [204, 205, 304];
/** A request message's id: 16 random bytes in base64url. */
export const MESSAGE_ID_BYTES = 16;

/** The encapsulated key's length in bytes: X25519's 32, after ML-KEM-768's 1088 in a hybrid. */
export function encBytes(suite: Suite): number {
  return suite === SUITE.hybrid ? 1120 : 32;
}

/** A message's clear part. */
export interface Header {
  /** How its key was agreed. */
  readonly suite: Suite;
  /** The id of the public key it was sealed for. */
  readonly keyId: string;
  /** Everything before `enc`, which the key schedule is bound to. */
  readonly prefix: Uint8Array<ArrayBuffer>;
  /** The sender's one-time public key. */
  readonly enc: Uint8Array<ArrayBuffer>;
  /** Each record's ciphertext, in order; the last one ends the message. */
  readonly records: readonly Uint8Array<ArrayBuffer>[];
}

/** The sealed head of a single value. */
export interface ValueHead {
  /** What the value is for. */
  readonly purpose: string;
  /** How the body is encoded: JSON, or the bytes as they are. */
  readonly type: "json" | "bytes";
}

/** The sealed head of a request. */
export interface RequestHead {
  /** The method it is for. */
  readonly m: string;
  /** The path it is for, as it is in the URL and without the query. */
  readonly p: string;
  /** The query it is for, as it is in the URL and without the `?`; absent when it is empty. */
  readonly q?: string;
  /** The body's content type; absent when it has no body, or an untyped one. */
  readonly t?: string;
  /** When it was sealed, in epoch milliseconds. */
  readonly at?: number;
  /** A random id, which no other request has. */
  readonly id?: string;
}

/** The sealed head of a reply. */
export interface ReplyHead {
  /** The reply's status, which must be the one it arrives with. */
  readonly s: number;
  /** The body's content type; absent for none. */
  readonly t?: string;
  /** Its `Content-Disposition`, which may hold a file's name; absent for none. */
  readonly d?: string;
}

/** The most bytes a request's body may have, by default: 10 MiB. */
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Checks a `maxBytes` option, on either side, and fills in its default.
 *
 * @throws {TypeError} for anything but a whole number above 0.
 */
export function checkMaxBytes(maxBytes: number = MAX_BYTES): number {
  // Typed, but a JavaScript caller may pass anything: an environment
  // variable's "10mb" would compare as no limit at all.
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)
    throw new TypeError("maxBytes must be a whole number of bytes above 0");
  return maxBytes;
}

/**
 * The length no message with a body of `maxBytes` goes over: the longest key
 * id, `enc` and head there are, and 20 bytes more for each record. How long a
 * message's head really is cannot be known before it is opened.
 */
export function maxMessageBytes(maxBytes: number): number {
  const content = 2 + 0xffff + maxBytes;
  return (
    KEY_ID_AT +
    MAX_KEY_ID +
    encBytes(SUITE.hybrid) +
    content +
    Math.ceil(content / RECORD_BYTES) * (4 + TAG_BYTES)
  );
}

/** The bytes before `enc`, for a message sealed for the key `keyId`. */
export function messagePrefix(
  keyId: string,
  suite: Suite,
): Uint8Array<ArrayBuffer> {
  const id = utf8(keyId);
  return concat(
    new Uint8Array([MAGIC_0, MAGIC_1, VERSION, suite, id.length]),
    id,
  );
}

/** HPKE's `info`: the label, the message's own prefix (which says its length) and the audience. */
export function infoOf(
  prefix: Uint8Array,
  audience: string,
): Uint8Array<ArrayBuffer> {
  return concat(utf8(INFO_LABEL), new Uint8Array(1), prefix, utf8(audience));
}

/** Record `index`'s nonce. A message has far fewer than 2^32 records. */
export function recordNonce(
  base: Uint8Array,
  index: number,
): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(base);
  const counter = u32(index);
  for (let i = 0; i < 4; i++) nonce[NONCE_BYTES - 4 + i] ^= counter[i];
  return nonce;
}

/** A record's associated data. */
export function recordAad(last: boolean): Uint8Array<ArrayBuffer> {
  return new Uint8Array([last ? 1 : 0]);
}

/** The content cut into records: at least one, even when it is empty. */
export function splitRecords(
  content: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer>[] {
  const records: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  do {
    records.push(content.subarray(at, at + RECORD_BYTES));
    at += RECORD_BYTES;
  } while (at < content.length);
  return records;
}

/** A whole message from its parts. */
export function joinMessage(
  prefix: Uint8Array,
  enc: Uint8Array,
  sealed: readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
  return concat(
    prefix,
    enc,
    ...sealed.flatMap((record) => [u32(record.length), record]),
  );
}

/**
 * Reads a message's clear part, before any key is used. Views into `message`,
 * not copies.
 *
 * @throws {DecryptionError} `MALFORMED` for another format, version or suite,
 *   a bad key id, a record of an impossible size, or bytes left over.
 */
export function readMessage(message: Uint8Array<ArrayBuffer>): Header {
  const malformed = (): DecryptionError => new DecryptionError("MALFORMED");
  if (
    message[0] !== MAGIC_0 ||
    message[1] !== MAGIC_1 ||
    message[2] !== VERSION ||
    (message[3] !== SUITE.classic && message[3] !== SUITE.hybrid)
  )
    throw malformed();
  const suite = message[3];
  const encAt = KEY_ID_AT + (message[KEY_ID_AT - 1] ?? 0);
  // Latin-1, so each byte is one character: the id's alphabet is ASCII.
  const keyId = String.fromCharCode(...message.subarray(KEY_ID_AT, encAt));
  if (!isKeyId(keyId)) throw malformed();
  const recordsAt = encAt + encBytes(suite);
  let at = recordsAt;
  if (message.length <= at) throw malformed();
  const view = new DataView(
    message.buffer,
    message.byteOffset,
    message.byteLength,
  );
  const records: Uint8Array<ArrayBuffer>[] = [];
  while (at < message.length) {
    if (message.length - at < 4) throw malformed();
    const length = view.getUint32(at);
    at += 4;
    const last = at + length === message.length;
    if (
      length > message.length - at ||
      length > RECORD_BYTES + TAG_BYTES ||
      // Every record but the last is full, and none is empty: one way to cut
      // a message, and no work to be had from thousands of tiny records.
      length <= (last ? TAG_BYTES : RECORD_BYTES + TAG_BYTES - 1)
    )
      throw malformed();
    records.push(message.subarray(at, at + length));
    at += length;
  }
  return {
    suite,
    keyId,
    prefix: message.subarray(0, encAt),
    enc: message.subarray(encAt, recordsAt),
    records,
  };
}

/** A content: `head` as JSON behind its length, then `body`. */
export function joinContent(
  head: ValueHead | RequestHead | ReplyHead | HelloHead,
  body: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const encoded = utf8(JSON.stringify(head));
  return concat(u16(encoded.length), encoded, body);
}

/** Strict UTF-8: damaged text is an error, not a replacement character. */
export function strictText(bytes: Uint8Array<ArrayBuffer>): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}

/**
 * A content's head and body back. The head is whatever JSON was sealed: each
 * kind's reader checks its own shape, so one kind never passes for another.
 *
 * @throws {DecryptionError} `MALFORMED` when it is not whole or not an object.
 */
export function readContent(content: Uint8Array<ArrayBuffer>): {
  /** The head's fields, not checked. */
  readonly head: Readonly<JsonObject>;
  /** The bytes after it. */
  readonly body: Uint8Array<ArrayBuffer>;
} {
  try {
    const bodyAt = 2 + ((content[0] << 8) | content[1]);
    if (content.length >= bodyAt) {
      const head = parseJson(strictText(content.subarray(2, bodyAt)));
      // Every kind's head is an object: a list is refused as one without fields.
      if (typeof head === "object" && head !== null && !Array.isArray(head))
        return { head, body: content.subarray(bodyAt) };
    }
  } catch {
    // Not JSON, or not text.
  }
  throw new DecryptionError("MALFORMED");
}

/** Refuses, inside a value, what JSON would turn into `{}` or an object of indexes. */
function refuseLossy<T>(
  this: Readonly<Record<string, T>>,
  key: string,
  value: T,
): T {
  // A Buffer's toJSON() has already answered for it in `value`.
  if (ArrayBuffer.isView(this[key])) throw lossy();
  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) !== "[object Object]"
  )
    throw lossy();
  return value;
}

/** The error for a value that would not arrive as it was. */
function lossy(): TypeError {
  return new TypeError(
    "encrypt() takes a JSON value, a Uint8Array or an ArrayBuffer (for a File, await file.arrayBuffer())",
  );
}

/**
 * A value's head and bytes, ready to seal.
 *
 * @throws {TypeError} for a value JSON cannot hold (`undefined`, a function,
 *   a symbol), or one that is or contains what JSON would empty without
 *   saying so: a `Blob`, a `Map`, a `Promise` nobody awaited, bytes inside
 *   an object.
 */
export function encodeValue<T>(
  value: T,
  purpose: string,
): Uint8Array<ArrayBuffer> {
  const bytes =
    value instanceof Uint8Array
      ? value
      : value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : undefined;
  const json =
    bytes === undefined ? JSON.stringify(value, refuseLossy) : undefined;
  if (bytes === undefined && json === undefined) throw lossy();
  return joinContent(
    { purpose, type: bytes ? "bytes" : "json" },
    bytes ?? utf8(json!),
  );
}

/**
 * A value back from its opened content, for `purpose`. What is inside was
 * written by whoever holds the public key, so its shape is checked too.
 *
 * @throws {DecryptionError} `MALFORMED` or `WRONG_PURPOSE`.
 */
export function decodeValue(
  content: Uint8Array<ArrayBuffer>,
  purpose: string,
): JsonValue | Uint8Array<ArrayBuffer> {
  const { head, body } = readContent(content);
  if (typeof head.purpose !== "string") throw new DecryptionError("MALFORMED");
  if (head.purpose !== purpose) throw new DecryptionError("WRONG_PURPOSE");
  if (head.type === "bytes") return new Uint8Array(body);
  try {
    if (head.type === "json") return parseJson(strictText(body));
  } catch {
    // Not JSON: malformed, as any other type is.
  }
  throw new DecryptionError("MALFORMED");
}

/** Checks a call's `purpose`, on either side. */
export function checkPurpose(
  options: Partial<PurposeOptions> | undefined,
): string {
  // Typed, but a JavaScript caller may pass anything.
  const purpose = options?.purpose;
  if (
    typeof purpose !== "string" ||
    purpose === "" ||
    purpose.length > MAX_TEXT
  )
    throw new TypeError(
      `purpose must be a string of 1 to ${MAX_TEXT} characters, such as "card"`,
    );
  return purpose;
}

/** Checks an `audience` option; `""` when there is none. */
export function checkAudience(audience: unknown): string {
  if (audience === undefined) return "";
  if (
    typeof audience !== "string" ||
    audience === "" ||
    audience.length > MAX_TEXT
  )
    throw new TypeError(
      `audience must be a string of 1 to ${MAX_TEXT} characters, the same on both sides`,
    );
  return audience;
}
