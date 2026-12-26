/**
 * The binary frame: one message on a binary transport (`tcp`, later `udp`),
 * with the fields that authenticate and sequence it. Big-endian throughout.
 *
 * ```
 * offset size field
 *      0    2 magic      0x42 0x4A ("BJ")
 *      2    1 version    0x01
 *      3    1 flags      bit 0 SEQUENCED, bit 1 SEALED, bit 2 HANDSHAKE, bit 3 RESET; others zero
 *      4    8 connId     a datagram binding's connection id; zero on TCP
 *     12    8 pn         packet number: per session and direction, rising on every frame
 *     20    8 seq        the message's sequence number when SEQUENCED, else zero
 *     28    8 ack        the highest seq received contiguously from the peer
 *     36    8 sack       selective acknowledgement bitmap (datagrams); zero on TCP
 *     44    2 fragIndex  0-based
 *     46    2 fragCount  1 when not fragmented
 *     48    N payload    the message's JSON as UTF-8, or its ciphertext when SEALED
 *   48+N 32|16 tag       HMAC-SHA256, or the AES-GCM tag when SEALED
 *
 * mac  = HMAC-SHA256(key, "BJ1b" LF sid LF dir LF header[0..48] payload)
 * seal = AES-256-GCM(k_dir, nonce = dirConst(4) || pn(8), payload,
 *                    aad = "BJ1b" LF sid LF dir LF header[0..48])
 * ```
 *
 * `sid` and `dir` are the text frame's (`frame.ts`): MAC'd or authenticated,
 * never sent. The 64-bit fields carry whole numbers up to 2^53 - 1; a frame
 * with a larger one is refused as malformed. The keys of a sealed session
 * are derived once, after the handshake ({@link sessionCiphers}).
 *
 * As for text, the length is checked first, then the tag, and only then is
 * the payload parsed. Internal; browser-safe.
 */

import type { AeadCipher, AesGcm } from "../aead";
import type { HmacSha256 } from "../mac";
import type { FrameMessage, FrameRole } from "./frame";
import { ConfigError } from "../../shared/errors";
import {
  AEAD_NONCE_BYTES,
  AEAD_TAG_BYTES,
  aeadInfo,
  hkdfSha256,
  subtleAesGcm,
} from "../aead";
import { constantTimeEqual, subtleHmacSha256, utf8 } from "../mac";
import { DATAGRAM_UNSEQUENCED_OPS } from "./datagram";
import {
  HELLO_SID,
  isSid,
  nonceFromBase64Url,
  sidFits,
  FRAME_NONCE_PATTERN,
  UNSEQUENCED_OPS,
} from "./frame";

/** The header's length, in bytes. */
export const BINARY_HEADER_BYTES = 48;
/** The length of an HMAC tag, in bytes. */
export const BINARY_MAC_BYTES = 32;
/** The binary frame's version byte. */
export const BINARY_FRAME_VERSION = 1;
/** The first line of a binary frame's MAC input and AAD. */
export const BINARY_FRAME_MAGIC = "BJ1b";

/** Flag: the frame carries a sequenced message (`seq` above 0). */
export const FLAG_SEQUENCED = 0x01;
/** Flag: the payload is AES-256-GCM ciphertext and the tag is 16 bytes. */
export const FLAG_SEALED = 0x02;
/**
 * Flag: a handshake frame: `hello`, `welcome`, or a refusal (a `close` at
 * seq 0 in the `welcome`'s place, MAC'd with the `hello`'s nonce).
 */
export const FLAG_HANDSHAKE = 0x04;
/** Flag: a stateless reset (datagram bindings). */
export const FLAG_RESET = 0x08;
/** Every flag bit version 1 defines. */
const KNOWN_FLAGS = FLAG_SEQUENCED | FLAG_SEALED | FLAG_HANDSHAKE | FLAG_RESET;

/** 2^32, to split a counter into two 32-bit words. */
const TWO_32 = 0x1_0000_0000;

/** A binary frame's header, as numbers. */
export interface BinaryFrameHeader {
  /** The flag bits. */
  flags: number;
  /** The 8-byte connection id: zero on TCP. */
  connId: Uint8Array;
  /** The packet number. */
  pn: number;
  /** The sequence number: `0` unless SEQUENCED. */
  seq: number;
  /** The peer's acknowledgement. */
  ack: number;
  /** The selective-acknowledgement bitmap's high 32 bits. */
  sackHigh: number;
  /** Its low 32 bits. */
  sackLow: number;
  /** This fragment's index, from 0. */
  fragIndex: number;
  /** How many fragments the message has: `1` when whole. */
  fragCount: number;
}

/** What a frame's header carries besides the flags, as a sender gives it. */
export interface BinaryFrameFields {
  /** The packet number. */
  pn: number;
  /** The sequence number; `0` for an unsequenced frame. */
  seq: number;
  /** The highest `seq` received contiguously from the peer. */
  ack: number;
  /** The connection id, 8 bytes. Default zero. */
  connId?: Uint8Array;
  /** The bitmap's high 32 bits. Default 0. */
  sackHigh?: number;
  /** Its low 32 bits. Default 0. */
  sackLow?: number;
  /** The fragment's index. Default 0. */
  fragIndex?: number;
  /** The message's fragment count. Default 1. */
  fragCount?: number;
}

/** How a frame is authenticated: one MAC key, or a sealing cipher. */
export interface BinaryFrameKeying {
  /** The session id, MAC'd or authenticated, not sent. */
  sid: string;
  /** The sender's role, MAC'd or authenticated, not sent. */
  dir: FrameRole;
  /** The MAC key (UTF-8 bytes of a secret key), for a frame that is not sealed. */
  key?: Uint8Array;
  /** The MAC implementation. Default WebCrypto. */
  mac?: HmacSha256;
  /** Seals the frame under the sender's direction key. Set, the frame is SEALED. */
  cipher?: AeadCipher;
}

/** Whether a number is a whole counter a 64-bit field carries here. */
function isCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** Writes a counter as two big-endian 32-bit words. */
function writeCounter(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, Math.floor(value / TWO_32));
  view.setUint32(offset + 4, value % TWO_32);
}

/** Reads a counter, or `-1` when it is over 2^53 - 1. */
function readCounter(view: DataView, offset: number): number {
  const high = view.getUint32(offset);
  if (high > 0x1f_ffff) {
    return -1;
  }
  return high * TWO_32 + view.getUint32(offset + 4);
}

/** The bytes a frame's MAC or AAD starts with: `"BJ1b" LF sid LF dir LF`. */
function prefixOf(sid: string, dir: FrameRole): Uint8Array {
  return utf8(`${BINARY_FRAME_MAGIC}\n${sid}\n${dir}\n`);
}

/** Two byte strings, one after the other. */
function concat(a: Uint8Array, b: Uint8Array, c?: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length + (c?.length ?? 0));
  out.set(a, 0);
  out.set(b, a.length);
  if (c !== undefined) {
    out.set(c, a.length + b.length);
  }
  return out;
}

/** The AES-GCM nonce of a frame: the sender's direction constant, then `pn`. */
export function aeadNonce(dir: FrameRole, pn: number): Uint8Array {
  const nonce = new Uint8Array(AEAD_NONCE_BYTES);
  const view = new DataView(nonce.buffer);
  view.setUint32(0, dir === "g" ? 0x67 : 0x65);
  writeCounter(view, 4, pn);
  return nonce;
}

/** Writes a header. Throws `ConfigError` for a field out of range. */
export function writeBinaryHeader(
  flags: number,
  fields: BinaryFrameFields,
): Uint8Array {
  const { pn, seq, ack } = fields;
  const fragIndex = fields.fragIndex ?? 0;
  const fragCount = fields.fragCount ?? 1;
  const sackHigh = fields.sackHigh ?? 0;
  const sackLow = fields.sackLow ?? 0;
  if (!isCounter(pn) || !isCounter(seq) || !isCounter(ack)) {
    throw new ConfigError(
      "pn, seq and ack are whole numbers from 0 to 2^53 - 1",
      { pn, seq, ack },
    );
  }
  if (
    !Number.isInteger(fragCount) ||
    fragCount < 1 ||
    fragCount > 0xffff ||
    !Number.isInteger(fragIndex) ||
    fragIndex < 0 ||
    fragIndex >= fragCount
  ) {
    throw new ConfigError("fragIndex is below fragCount, from 1 to 65535", {
      fragIndex,
      fragCount,
    });
  }
  if (
    !Number.isInteger(sackHigh) ||
    sackHigh < 0 ||
    sackHigh >= TWO_32 ||
    !Number.isInteger(sackLow) ||
    sackLow < 0 ||
    sackLow >= TWO_32
  ) {
    throw new ConfigError("sackHigh and sackLow are 32-bit words");
  }
  if ((flags & ~KNOWN_FLAGS) !== 0) {
    throw new ConfigError("Unknown frame flags", { flags });
  }
  const header = new Uint8Array(BINARY_HEADER_BYTES);
  const view = new DataView(header.buffer);
  header[0] = 0x42;
  header[1] = 0x4a;
  header[2] = BINARY_FRAME_VERSION;
  header[3] = flags;
  if (fields.connId !== undefined) {
    if (!(fields.connId instanceof Uint8Array) || fields.connId.length !== 8) {
      throw new ConfigError("connId is 8 bytes");
    }
    header.set(fields.connId, 4);
  }
  writeCounter(view, 12, pn);
  writeCounter(view, 20, seq);
  writeCounter(view, 28, ack);
  view.setUint32(36, sackHigh);
  view.setUint32(40, sackLow);
  view.setUint16(44, fragIndex);
  view.setUint16(46, fragCount);
  return header;
}

/**
 * Builds one frame around `payload`: the header, then the payload MAC'd, or
 * sealed when `keying.cipher` is set (which adds `FLAG_SEALED`). The low
 * level: no check of what the payload is. {@link encodeBinaryFrame} is the
 * one a session uses.
 */
export async function encodeBinaryPayload(
  payload: Uint8Array,
  flags: number,
  fields: BinaryFrameFields,
  keying: BinaryFrameKeying,
): Promise<Uint8Array> {
  const { sid, dir, cipher } = keying;
  if (!isSid(sid)) {
    throw new ConfigError("Not a usable sid", { sid });
  }
  if (dir !== "g" && dir !== "e") {
    throw new ConfigError('dir is the sender\'s role: "g" or "e"', { dir });
  }
  const header = writeBinaryHeader(
    cipher === undefined ? flags & ~FLAG_SEALED : flags | FLAG_SEALED,
    fields,
  );
  const prefix = prefixOf(sid, dir);
  if (cipher !== undefined) {
    const sealed = await cipher.seal(
      aeadNonce(dir, fields.pn),
      payload,
      concat(prefix, header),
    );
    return concat(header, sealed);
  }
  const { key } = keying;
  if (!(key instanceof Uint8Array) || key.length === 0) {
    throw new ConfigError("A frame key is the secret's UTF-8 bytes, not empty");
  }
  const tag = await (keying.mac ?? subtleHmacSha256)(
    key,
    concat(prefix, header, payload),
  );
  return concat(header, payload, tag);
}

/** A message's binary payload and flags, checked once: what a frame is built around. */
export interface BinaryFramePayload {
  /** The message's JSON, as UTF-8. */
  readonly payload: Uint8Array;
  /** `SEQUENCED` and `HANDSHAKE` as the op says; `SEALED` is the keying's. */
  readonly flags: number;
}

/**
 * Checks one message for a binary frame and serialises it: its JSON as
 * UTF-8, `SEQUENCED` when `seq` is above 0, `HANDSHAKE` for `hello` and
 * `welcome`. Throws `ConfigError` for anything that could only be a bug on
 * this side, as the text encoder does: a `seq` that disagrees with the op,
 * or a `sid` the op cannot be MAC'd with. A session keeps the result to
 * build the frame again under a new packet number when it replays it.
 *
 * On a datagram session (`datagram`), `heartbeat`, `ping`, `pong` and
 * `progress` may also go at `seq` 0.
 */
export function binaryFramePayload(
  message: FrameMessage,
  seq: number,
  sid: string,
  datagram = false,
): BinaryFramePayload {
  if (
    message === null ||
    typeof message !== "object" ||
    typeof message.op !== "string"
  ) {
    throw new ConfigError("A frame carries a JSON object with a string op");
  }
  const { op } = message;
  const refusal = isRefusal(op, seq);
  if (
    !isSid(sid) ||
    !sidFits(op, sid) ||
    (refusal && !FRAME_NONCE_PATTERN.test(sid))
  ) {
    throw new ConfigError("This sid cannot carry this op", { sid, op });
  }
  if (
    (seq === 0) !== UNSEQUENCED_OPS.has(op) &&
    !refusal &&
    !(datagram && DATAGRAM_UNSEQUENCED_OPS.has(op))
  ) {
    throw new ConfigError(
      "seq is 0 exactly for hello, welcome, ack and a refusal's close",
      { seq, op },
    );
  }
  const json = JSON.stringify(message) as string | undefined;
  if (json === undefined || !json.startsWith("{")) {
    throw new ConfigError("A frame's message must serialise to a JSON object");
  }
  const handshake = op === "hello" || op === "welcome" || refusal;
  return {
    payload: utf8(json),
    flags: (seq > 0 ? FLAG_SEQUENCED : 0) | (handshake ? FLAG_HANDSHAKE : 0),
  };
}

/**
 * Whether a frame is a refusal: a `close` at seq 0, which takes the
 * `welcome`'s place when the dialled side refuses a `hello` it verified.
 */
function isRefusal(op: string, seq: number): boolean {
  return op === "close" && seq === 0;
}

/** The bytes a frame around `payload` takes on the wire: header, payload and tag. */
export function binaryFrameBytes(payload: Uint8Array, sealed: boolean): number {
  return (
    BINARY_HEADER_BYTES +
    payload.byteLength +
    (sealed ? AEAD_TAG_BYTES : BINARY_MAC_BYTES)
  );
}

/**
 * Encodes one message as a binary frame ({@link binaryFramePayload}), MAC'd
 * or sealed. Throws `ConfigError` as that does, and for a handshake frame
 * given a cipher.
 */
export async function encodeBinaryFrame(
  message: FrameMessage,
  fields: BinaryFrameFields,
  keying: BinaryFrameKeying,
): Promise<Uint8Array> {
  const { payload, flags } = binaryFramePayload(
    message,
    fields.seq,
    keying.sid,
  );
  if ((flags & FLAG_HANDSHAKE) !== 0 && keying.cipher !== undefined) {
    throw new ConfigError("A handshake frame is MAC'd, never sealed");
  }
  return encodeBinaryPayload(payload, flags, fields, keying);
}

/** Why a binary frame was refused: the text frame's reasons. */
export type BinaryFrameRefusal = "too-large" | "malformed" | "mac" | "context";

/** A frame's parts, before anything is verified. */
export interface ParsedBinaryFrame {
  /** The header, as numbers. */
  header: BinaryFrameHeader;
  /** The header's 48 bytes, as received. */
  headerBytes: Uint8Array;
  /** The payload (or ciphertext), as received. */
  payload: Uint8Array;
  /** The tag: 32 bytes, or 16 when SEALED. */
  tag: Uint8Array;
}

/** What {@link parseBinaryFrame} found. */
export type ParseBinaryFrameResult =
  | {
      /** The bytes have a binary frame's shape. */
      ok: true;
      /** Its parts. */
      frame: ParsedBinaryFrame;
    }
  | {
      /** They do not. */
      ok: false;
      /** `too-large` or `malformed`. */
      reason: "too-large" | "malformed";
      /** What is wrong, safe to log. */
      detail: string;
    };

/** A refusal. */
function refuse<R extends string>(
  reason: R,
  detail: string,
): { ok: false; reason: R; detail: string } {
  return { ok: false, reason, detail };
}

/**
 * Splits a binary frame into its parts, checking only their shape: the
 * length, the magic and version, the flags, the counters and the fragment
 * fields. Nothing is verified. `maxBytes` bounds the whole frame.
 */
export function parseBinaryFrame(
  bytes: Uint8Array,
  maxBytes?: number,
): ParseBinaryFrameResult {
  if (!(bytes instanceof Uint8Array)) {
    return refuse("malformed", "A frame is bytes");
  }
  if (maxBytes !== undefined && bytes.length > maxBytes) {
    return refuse("too-large", `The frame is over ${maxBytes} bytes`);
  }
  if (bytes.length < BINARY_HEADER_BYTES + AEAD_TAG_BYTES + 1) {
    return refuse("malformed", "The frame is shorter than a header and a tag");
  }
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4a) {
    return refuse("malformed", 'A binary frame starts "BJ"');
  }
  if (bytes[2] !== BINARY_FRAME_VERSION) {
    return refuse(
      "malformed",
      `A binary frame of version ${bytes[2]}, and this side reads version ${BINARY_FRAME_VERSION}`,
    );
  }
  const flags = bytes[3];
  if ((flags & ~KNOWN_FLAGS) !== 0) {
    return refuse(
      "malformed",
      "The frame sets a flag version 1 does not define",
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pn = readCounter(view, 12);
  const seq = readCounter(view, 20);
  const ack = readCounter(view, 28);
  if (pn < 0 || seq < 0 || ack < 0) {
    return refuse("malformed", "pn, seq and ack are at most 2^53 - 1");
  }
  if (seq > 0 !== ((flags & FLAG_SEQUENCED) !== 0)) {
    return refuse("malformed", "SEQUENCED is set exactly when seq is above 0");
  }
  const fragIndex = view.getUint16(44);
  const fragCount = view.getUint16(46);
  if (fragCount < 1 || fragIndex >= fragCount) {
    return refuse("malformed", "fragIndex is below fragCount, at least 1");
  }
  const tagBytes =
    (flags & FLAG_SEALED) === 0 ? BINARY_MAC_BYTES : AEAD_TAG_BYTES;
  if (bytes.length < BINARY_HEADER_BYTES + tagBytes + 1) {
    return refuse("malformed", "The frame has no payload");
  }
  const end = bytes.length - tagBytes;
  return {
    ok: true,
    frame: {
      header: {
        flags,
        connId: bytes.subarray(4, 12),
        pn,
        seq,
        ack,
        sackHigh: view.getUint32(36),
        sackLow: view.getUint32(40),
        fragIndex,
        fragCount,
      },
      headerBytes: bytes.subarray(0, BINARY_HEADER_BYTES),
      payload: bytes.subarray(BINARY_HEADER_BYTES, end),
      tag: bytes.subarray(end),
    },
  };
}

/** How a received frame is checked. */
export interface OpenBinaryFrameOptions {
  /** The session id it must belong to. */
  sid: string;
  /** The **sender's** role: the peer's. */
  dir: FrameRole;
  /** The secret's keys as UTF-8 bytes; any verifies an unsealed frame. */
  keys: readonly Uint8Array[];
  /** The MAC implementation. Default WebCrypto. */
  mac?: HmacSha256;
  /**
   * Opens frames under the peer's direction key. Set, the session is sealed
   * and an unsealed frame is refused; unset, a sealed one is.
   */
  cipher?: AeadCipher;
  /** The largest frame accepted, in bytes. Omitted, no limit. */
  maxBytes?: number;
}

/** A frame whose tag verified: the header and the plaintext payload. */
export interface OpenedBinaryFrame {
  /** The header. */
  header: BinaryFrameHeader;
  /** The payload: the JSON (or a fragment of it), decrypted when it was sealed. */
  payload: Uint8Array;
  /** Which key verified it: `0` the current one; `-1` for a sealed frame. */
  keyIndex: number;
}

/** What {@link openBinaryFrame} decided. */
export type OpenBinaryFrameResult =
  | {
      /** Authentic. */
      ok: true;
      /** It. */
      frame: OpenedBinaryFrame;
    }
  | {
      /** Refused. */
      ok: false;
      /** Why. */
      reason: BinaryFrameRefusal;
      /** What is wrong, safe to log. */
      detail: string;
    };

/**
 * Parses a frame and checks its tag, in that order: the MAC under `sid` and
 * `dir` (every key tried, in constant time), or the AES-GCM tag under the
 * session's cipher. Does not read the payload: a fragment is opened alone,
 * and its message only once whole.
 */
export async function openBinaryFrame(
  bytes: Uint8Array,
  options: OpenBinaryFrameOptions,
): Promise<OpenBinaryFrameResult> {
  const { sid, dir, keys, cipher } = options;
  if (!isSid(sid)) {
    throw new ConfigError("Not a usable sid", { sid });
  }
  if (dir !== "g" && dir !== "e") {
    throw new ConfigError('dir is the sender\'s role: "g" or "e"', { dir });
  }
  const parsed = parseBinaryFrame(bytes, options.maxBytes);
  if (!parsed.ok) {
    return parsed;
  }
  const { header, headerBytes, payload, tag } = parsed.frame;
  const sealed = (header.flags & FLAG_SEALED) !== 0;
  if (sealed !== (cipher !== undefined)) {
    return refuse(
      "context",
      sealed
        ? "A sealed frame on a session that is not sealed"
        : "A frame that is not sealed on a sealed session",
    );
  }
  const prefix = prefixOf(sid, dir);
  if (cipher !== undefined) {
    const opened = await cipher.open(
      aeadNonce(dir, header.pn),
      concat(payload, tag),
      concat(prefix, headerBytes),
    );
    if (opened === undefined) {
      return refuse(
        "mac",
        "The frame does not open under this session's key for this sender",
      );
    }
    return { ok: true, frame: { header, payload: opened, keyIndex: -1 } };
  }
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new ConfigError("At least one frame key is needed");
  }
  const input = concat(prefix, headerBytes, payload);
  const hmac = options.mac ?? subtleHmacSha256;
  let keyIndex = -1;
  for (let index = 0; index < keys.length && keyIndex < 0; index++) {
    if (constantTimeEqual(await hmac(keys[index], input), tag)) {
      keyIndex = index;
    }
  }
  if (keyIndex < 0) {
    return refuse(
      "mac",
      "The frame's MAC matches no key for this session and sender",
    );
  }
  return { ok: true, frame: { header, payload, keyIndex } };
}

/** A verified, whole frame, its message parsed. */
export interface DecodedBinaryFrame {
  /** The header. */
  header: BinaryFrameHeader;
  /** The sequence number. */
  seq: number;
  /** The peer's acknowledgement. */
  ack: number;
  /** The packet number. */
  pn: number;
  /** The message. */
  message: FrameMessage;
  /** The JSON, as received. */
  json: string;
  /** Which key verified it: `-1` for a sealed frame. */
  keyIndex: number;
}

/** What {@link decodeBinaryFrame} decided. */
export type DecodeBinaryFrameResult =
  | {
      /** Authentic and well formed. */
      ok: true;
      /** It. */
      frame: DecodedBinaryFrame;
    }
  | {
      /** Refused. */
      ok: false;
      /** Why. */
      reason: BinaryFrameRefusal;
      /** What is wrong, safe to log. */
      detail: string;
    };

/** Strict UTF-8: a payload that is not is refused, not repaired. */
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The message of a whole payload, checked against its header as the text
 * decoder checks a line: an object with a string `op`, `seq` 0 exactly for
 * the unsequenced ops, `HANDSHAKE` exactly for `hello` and `welcome`, and an
 * op that fits the `sid`. On a datagram session (`datagram`), `heartbeat`,
 * `ping`, `pong` and `progress` may come at either.
 */
export function readBinaryMessage(
  header: BinaryFrameHeader,
  payload: Uint8Array,
  sid: string,
  datagram = false,
):
  | { ok: true; message: FrameMessage; json: string }
  | { ok: false; reason: "malformed" | "context"; detail: string } {
  let json: string;
  try {
    json = strictUtf8.decode(payload);
  } catch {
    return refuse("malformed", "The frame's payload is not UTF-8");
  }
  let message: unknown;
  try {
    message = JSON.parse(json);
  } catch {
    return refuse("malformed", "The frame's message is not JSON");
  }
  if (
    message === null ||
    typeof message !== "object" ||
    Array.isArray(message) ||
    typeof (message as { op?: unknown }).op !== "string"
  ) {
    return refuse(
      "malformed",
      "The frame's message is not an object with a string op",
    );
  }
  const { op } = message as FrameMessage;
  const refusal = isRefusal(op, header.seq);
  if (
    (header.seq === 0) !== UNSEQUENCED_OPS.has(op) &&
    !refusal &&
    !(datagram && DATAGRAM_UNSEQUENCED_OPS.has(op))
  ) {
    return refuse(
      "context",
      `seq ${header.seq} cannot carry "${op}": 0 is for hello, welcome, ack and a refusal's close`,
    );
  }
  const handshake = op === "hello" || op === "welcome" || refusal;
  if (handshake !== ((header.flags & FLAG_HANDSHAKE) !== 0)) {
    return refuse(
      "context",
      "HANDSHAKE is set exactly on hello, welcome and a refusal's close",
    );
  }
  if (!sidFits(op, sid) || (refusal && !FRAME_NONCE_PATTERN.test(sid))) {
    return refuse("context", `"${op}" cannot be MAC'd with this sid`);
  }
  return { ok: true, message: message as FrameMessage, json };
}

/**
 * Parses, authenticates and reads one whole binary frame: {@link
 * openBinaryFrame}, then {@link readBinaryMessage}. A fragment is refused
 * here as `context`: the datagram binding reassembles fragments first.
 * Replay and order are the session's to decide.
 */
export async function decodeBinaryFrame(
  bytes: Uint8Array,
  options: OpenBinaryFrameOptions,
): Promise<DecodeBinaryFrameResult> {
  const opened = await openBinaryFrame(bytes, options);
  if (!opened.ok) {
    return opened;
  }
  const { header, payload, keyIndex } = opened.frame;
  if (header.fragCount !== 1) {
    return refuse("context", "A fragment, where whole frames are carried");
  }
  if ((header.flags & FLAG_RESET) !== 0) {
    return refuse("context", "A reset frame, where none is carried");
  }
  const read = readBinaryMessage(header, payload, options.sid);
  if (!read.ok) {
    return read;
  }
  return {
    ok: true,
    frame: {
      header,
      seq: header.seq,
      ack: header.ack,
      pn: header.pn,
      message: read.message,
      json: read.json,
      keyIndex,
    },
  };
}

/** A sealed session's two ciphers: the one this side seals with, and the peer's it opens with. */
export interface SessionCiphers {
  /** Seals what this side sends. */
  send: AeadCipher;
  /** Opens what the peer sends. */
  receive: AeadCipher;
}

/** The two direction keys of a sealed session, as bytes: for the test vectors. */
export async function sessionKeys(
  key: Uint8Array,
  sid: string,
  mac: HmacSha256 = subtleHmacSha256,
): Promise<{ g: Uint8Array; e: Uint8Array }> {
  const dot = typeof sid === "string" ? sid.indexOf(".") : -1;
  const dialler = dot < 0 ? undefined : nonceFromBase64Url(sid.slice(0, dot));
  const dialled = dot < 0 ? undefined : nonceFromBase64Url(sid.slice(dot + 1));
  if (sid === HELLO_SID || dialler === undefined || dialled === undefined) {
    throw new ConfigError(
      "A sealed session's sid is its two 22-character nonces, joined by a dot",
      { sid },
    );
  }
  const salt = concat(dialler, dialled);
  return {
    g: await hkdfSha256(key, salt, aeadInfo("g"), 32, mac),
    e: await hkdfSha256(key, salt, aeadInfo("e"), 32, mac),
  };
}

/**
 * Derives a sealed session's ciphers, as the sealing rule says: HKDF-SHA256
 * with the secret key as input, the two nonces' 32 bytes as salt and
 * `"bun-jobs/1 aead g"` or `"… e"` as info, one 32-byte key per direction.
 * `role` is this side's.
 */
export async function sessionCiphers(
  key: Uint8Array,
  sid: string,
  role: FrameRole,
  options: {
    /** The MAC implementation, for HKDF. Default WebCrypto. */
    mac?: HmacSha256;
    /** The cipher implementation. Default WebCrypto. */
    aesGcm?: AesGcm;
  } = {},
): Promise<SessionCiphers> {
  const keys = await sessionKeys(key, sid, options.mac);
  const aes = options.aesGcm ?? subtleAesGcm;
  const own = role === "g" ? keys.g : keys.e;
  const peer = role === "g" ? keys.e : keys.g;
  return { send: await aes(own), receive: await aes(peer) };
}
