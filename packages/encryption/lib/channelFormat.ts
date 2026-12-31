/**
 * What an encrypted WebSocket channel adds to the message format
 * (`format.ts`), shared by both halves. A module of its own, so that an app
 * that opens no channel does not load it.
 *
 * A channel's first message is the client's hello: an ordinary message whose
 * head is a {@link HelloHead} and which carries nothing else. The rest are, each
 * of them one WebSocket message:
 *
 * ```
 * answer   "BX" | version 1 | 129 | answer nonce | the server's first frame
 * frame    ciphertext and tag of: u8 type | the bytes
 * ```
 *
 * Frame `n` of a direction is sealed under that direction's key and base nonce
 * XOR `n`, without associated data. `n` is not sent: a WebSocket keeps its
 * order, so a frame that is changed, moved, repeated or left out does not open.
 */
import type { ChannelPayload } from "./types";
import { concat, utf8 } from "./bytes";
import { MAGIC_0, MAGIC_1, recordNonce, strictText, VERSION } from "./format";

/** The fourth byte of a server's answer to a channel's hello. */
const ANSWER_KIND = 129;
/** An answer's clear part before its nonce: "BX", the version and the kind. */
export const ANSWER_PREFIX = [MAGIC_0, MAGIC_1, VERSION, ANSWER_KIND] as const;
/** The random bytes with which the server makes each connection's keys new, and their number. */
export const ANSWER_NONCE_BYTES = 32;
/** The context a channel's secret is exported under. */
export const CHANNEL_LABEL = "bunnery/encryption/1 channel";
/** The longest hello, in bytes: its path and query fit in one record. */
export const MAX_HELLO_BYTES = 64 * 1024;
/** A frame's first byte, under the encryption. */
export const FRAME = {
  /** Text, as UTF-8. */
  text: 0,
  /** Bytes. */
  bytes: 1,
  /** The server took the hello: its first frame, and only that one. */
  accepted: 2,
} as const;
/** The most frames one direction's key seals: their number is 32 bits of the nonce. */
const MAX_FRAMES = 2 ** 32;
/** The most bytes one direction's key seals: 1 TiB, well inside what AES-GCM is safe for. */
const MAX_FRAME_BYTES = 2 ** 40;
/** The close code of an encrypted connection that broke: another one, with new keys, may be opened. */
export const BROKEN = 4700;
/** The sealed head of a channel's hello. */
export interface HelloHead {
  /** The path the client connected to, as it is in the URL and without the query. */
  readonly c: string;
  /** The query, as it is in the URL and without the `?`; absent when it is empty. */
  readonly q?: string;
  /** The subprotocol the client asked for; absent for none. */
  readonly sp?: string;
}

/**
 * A frame's content, in memory of its own: the caller may change `data` afterwards.
 *
 * @throws {TypeError} for what is not text or bytes, such as a `Blob`.
 */
export function encodeFrame(data: ChannelPayload): Uint8Array<ArrayBuffer> {
  if (typeof data === "string")
    return concat(new Uint8Array([FRAME.text]), utf8(data));
  if (!ArrayBuffer.isView(data) && !(data instanceof ArrayBuffer))
    throw new TypeError(
      "An encrypted channel sends text, an ArrayBuffer or a view of one",
    );
  return concat(
    new Uint8Array([FRAME.bytes]),
    ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data),
  );
}

/**
 * What a frame carried; `undefined` for a type that is not data, or text that
 * is not UTF-8.
 */
export function decodeFrame(
  content: Uint8Array<ArrayBuffer>,
): string | Uint8Array<ArrayBuffer> | undefined {
  const data = content.subarray(1);
  if (content[0] === FRAME.bytes) return data;
  try {
    if (content[0] === FRAME.text) return strictText(data);
  } catch {
    // Not text: malformed, as any other type is.
  }
  return undefined;
}

/**
 * Numbers the frames of one direction, from 0. Each half numbers for itself,
 * so a missing or an added frame puts them out of step.
 *
 * @param frames How many the key may protect.
 * @param bytes  How many bytes it may protect.
 * @returns What answers the next frame's nonce, given its length, and throws a
 *   `RangeError` once the key has done its share: a repeated nonce would give
 *   the key away.
 */
export function frameNonces(
  base: Uint8Array,
  frames = MAX_FRAMES,
  bytes = MAX_FRAME_BYTES,
): (length: number) => Uint8Array<ArrayBuffer> {
  let index = 0;
  let protectedBytes = 0;
  return (length) => {
    protectedBytes += length;
    if (index >= frames || protectedBytes > bytes)
      throw new RangeError("The connection needs new keys");
    return recordNonce(base, index++);
  };
}
