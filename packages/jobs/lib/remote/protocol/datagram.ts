/**
 * The datagram rules of the binary frame: what a `udp` session needs that a
 * TCP one does not. Two pieces, both pure:
 *
 * - {@link PacketWindow}: anti-replay over packet numbers that may arrive
 *   out of order or twice. A sliding window of {@link PACKET_WINDOW}
 *   packets, the technique IPsec and DTLS use: a `pn` above the highest
 *   seen moves the window, one inside it is accepted once, one below it is
 *   dropped.
 * - {@link resetToken}: the stateless-reset token of a connection id,
 *   `HMAC-SHA256(key, "reset" LF connId)[0..16]`. Every instance holding the
 *   secret computes the same one, so an instance that does not know a
 *   session can still tell its dialler to start again, and the dialler,
 *   which learned the token in `welcome`, can verify it.
 *
 * - {@link DatagramLink}: what a datagram transport tells the session's
 *   channel, under {@link DATAGRAM_LINK}: the connection id its frames
 *   carry, the datagram and message bounds, and the hooks the reliability
 *   layer calls.
 * - The `RESET` datagram ({@link encodeResetDatagram},
 *   {@link readResetDatagram}).
 *
 * Internal. Browser-safe: no Bun or Node import.
 */

import type { HmacSha256 } from "../mac";

/** How many packet numbers the replay window remembers below the highest seen. */
export const PACKET_WINDOW = 1024;

/** The window as 32-bit words. */
const WORDS = PACKET_WINDOW / 32;

/** The bytes of a stateless-reset token. */
export const RESET_TOKEN_BYTES = 16;

/** The bytes of a connection id. */
export const CONN_ID_BYTES = 8;

/** `"reset" LF`, the token's label. */
const RESET_LABEL = new TextEncoder().encode("reset\n");

/**
 * Anti-replay for one direction of a datagram session. `pn` is a
 * non-negative integer below 2^53, as the binary frame carries it.
 *
 * The bitmap is a ring of 32-bit words indexed by `pn` itself, so moving the
 * window clears only the words it passes over, and nothing is shifted.
 */
export class PacketWindow {
  /** Bit `pn % PACKET_WINDOW` set when that `pn` (within the window) was seen. */
  readonly #bits = new Uint32Array(WORDS);
  /** The highest `pn` accepted, or `-1` before the first. */
  #highest = -1;

  /** The highest packet number accepted so far, or `-1` before the first. */
  highest(): number {
    return this.#highest;
  }

  /**
   * Whether `pn` is new: inside the window and not seen, or above the
   * highest. A new one is recorded. A duplicate, or one older than the
   * window, is `false`: drop it silently.
   */
  accept(pn: number): boolean {
    if (!Number.isSafeInteger(pn) || pn < 0) {
      return false;
    }
    const highest = this.#highest;
    if (pn > highest) {
      this.#advance(highest, pn);
      this.#highest = pn;
      this.#set(pn);
      return true;
    }
    if (highest - pn >= PACKET_WINDOW) {
      return false;
    }
    if (this.#has(pn)) {
      return false;
    }
    this.#set(pn);
    return true;
  }

  /** Clears the bits of every `pn` from `from + 1` to `to` that the ring reuses. */
  #advance(from: number, to: number): void {
    if (to - from >= PACKET_WINDOW) {
      this.#bits.fill(0);
      return;
    }
    for (let pn = from + 1; pn <= to; pn++) {
      const slot = pn % PACKET_WINDOW;
      if ((slot & 31) === 0 && to - pn >= 31) {
        // A whole word passed over: clear it at once.
        this.#bits[slot >>> 5] = 0;
        pn += 31;
      } else {
        this.#bits[slot >>> 5] &= ~(1 << (slot & 31));
      }
    }
  }

  /** Records `pn`. */
  #set(pn: number): void {
    const slot = pn % PACKET_WINDOW;
    this.#bits[slot >>> 5] |= 1 << (slot & 31);
  }

  /** Whether `pn` is recorded. */
  #has(pn: number): boolean {
    const slot = pn % PACKET_WINDOW;
    return (this.#bits[slot >>> 5] & (1 << (slot & 31))) !== 0;
  }
}

/**
 * The stateless-reset token of `connId` under `key`: the first
 * {@link RESET_TOKEN_BYTES} bytes of `HMAC-SHA256(key, "reset" LF connId)`.
 */
export async function resetToken(
  mac: HmacSha256,
  key: Uint8Array,
  connId: Uint8Array,
): Promise<Uint8Array> {
  if (connId.length !== CONN_ID_BYTES) {
    throw new RangeError(`resetToken(): connId is ${CONN_ID_BYTES} bytes`);
  }
  const message = new Uint8Array(RESET_LABEL.length + CONN_ID_BYTES);
  message.set(RESET_LABEL, 0);
  message.set(connId, RESET_LABEL.length);
  const digest = await mac(key, message);
  return digest.slice(0, RESET_TOKEN_BYTES);
}

/** Whether two tokens are equal, in time that does not depend on where they differ. */
export function sameToken(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < a.length; index++) {
    difference |= a[index] ^ b[index];
  }
  return difference === 0;
}

/** The largest datagram by default, header and tag included: under IPv6's 1,280-byte minimum MTU with its headers. */
export const DATAGRAM_BYTES = 1200;

/** The largest datagram a session may be configured for: a plain Ethernet path's 1,500 bytes less the IPv6 and UDP headers. */
export const DATAGRAM_BYTES_MAX = 1452;

/** The bytes a `hello` datagram is padded to, so a `welcome` no larger than it amplifies nothing. */
export const HELLO_DATAGRAM_BYTES = 1200;

/** The largest message by default on a datagram session: 64 KiB, cut into fragments. */
export const DATAGRAM_MESSAGE_BYTES = 64 * 1024;

/** The largest message a datagram session may be configured for: 256 KiB. */
export const DATAGRAM_MESSAGE_BYTES_MAX = 256 * 1024;

/** The fragments in flight by default before an acknowledgement. */
export const DATAGRAM_WINDOW = 32;

/**
 * How far past the last fragment delivered a receiver keeps fragments that
 * arrive early: the most a window may be. Fragments further ahead are
 * dropped, and their sender sends them again.
 */
export const DATAGRAM_RECEIVE_AHEAD = 256;

/** The retransmission timeout before any round trip is measured, in ms. */
export const RTO_INITIAL_MS = 1000;

/** The shortest retransmission timeout, in ms. */
export const RTO_MIN_MS = 200;

/** The longest retransmission timeout, in ms. */
export const RTO_MAX_MS = 10_000;

/** How many times one fragment is sent again before the session is given up. */
export const MAX_RETRANSMITS = 8;

/** When a `hello` with no `welcome` is sent again, in ms after the one before: 1 s, 2 s, then 4 s. */
export const HELLO_RETRY_MS: readonly number[] = [1000, 2000, 4000];

/**
 * How long a receiver holds fragments past a missing one, in ms, before the
 * session is given up: the missing fragment's sender sends it again well
 * within this.
 */
export const REASSEMBLY_TIMEOUT_MS = 30_000;

/** The longest keepalive a datagram target takes, in ms: NATs forget a UDP flow after 30 s. */
export const DATAGRAM_KEEPALIVE_MAX_MS = 25_000;

/**
 * The messages a datagram session may send unsequenced: periodic and
 * idempotent, so the next one supersedes a lost one and none is sent again.
 * One too large for a single datagram goes sequenced instead.
 */
export const DATAGRAM_UNSEQUENCED_OPS: ReadonlySet<string> = new Set([
  "heartbeat",
  "ping",
  "pong",
  "progress",
]);

/**
 * What a datagram transport tells the session's channel: found on the
 * transport's session object under {@link DATAGRAM_LINK}.
 */
export interface DatagramLink {
  /** The connection id every datagram of the session carries, 8 bytes. */
  readonly connId: Uint8Array;
  /** The largest datagram, header and tag included. */
  readonly maxDatagramBytes: number;
  /** The largest message, once its fragments are joined. */
  readonly maxMessageBytes: number;
  /** The fragments in flight before an acknowledgement, at most. */
  readonly window: number;
  /** The dialled side: the bytes of the `hello` it answers, which its `welcome` may not exceed. */
  readonly helloBytes?: number;
  /**
   * Told of each datagram that opened under the session's keys: the
   * dialled side moves the session to the address it came from (a NAT
   * rebinding).
   */
  readonly authentic?: (frame: Uint8Array) => void;
  /** The dialling side: the stateless-reset token the verified `welcome` carried. */
  readonly expectReset?: (token: Uint8Array) => void;
  /** The dialled side: the stateless-reset token its `welcome` carries, unpadded base64url. */
  readonly resetToken?: string;
  /** Ends the transport: the reliability layer gave the session up. */
  readonly fail: (reason: string) => void;
  /** The fixed timings, shortened by tests only. */
  readonly timing?: DatagramTiming;
}

/** The reliability layer's fixed timings: no option sets them; tests shorten them. */
export interface DatagramTiming {
  /** Default {@link RTO_INITIAL_MS}. */
  readonly rtoInitialMs?: number;
  /** Default {@link RTO_MIN_MS}. */
  readonly rtoMinMs?: number;
  /** Default {@link RTO_MAX_MS}. */
  readonly rtoMaxMs?: number;
  /** Default {@link MAX_RETRANSMITS}. */
  readonly maxRetransmits?: number;
  /** Default {@link HELLO_RETRY_MS}. */
  readonly helloRetryMs?: readonly number[];
  /** Default {@link REASSEMBLY_TIMEOUT_MS}. */
  readonly reassemblyMs?: number;
}

/** The key of a transport session's {@link DatagramLink}. */
export const DATAGRAM_LINK: unique symbol = Symbol.for(
  "@bunnery/jobs.remote.datagram",
);

/** A transport session (or channel) that carries its {@link DatagramLink}. */
export type WithDatagramLink<T extends object> = T & {
  readonly [DATAGRAM_LINK]: DatagramLink;
};

/**
 * The key, on a reverse facet's listen context, of the function that
 * computes a connection id's stateless-reset token with the worker's key:
 * a listening datagram facet needs it for the `welcome` it lets the worker
 * send and for the `RESET` it answers an unknown connection id with. A
 * facet that finds none sends no reset.
 */
export const DATAGRAM_RESET: unique symbol = Symbol.for(
  "@bunnery/jobs.remote.datagram-reset",
);

/** Computes the stateless-reset token of a connection id. */
export type DatagramResetTokens = (connId: Uint8Array) => Promise<Uint8Array>;

/** Whether a value is a reset-token function. */
function isResetTokens(value: unknown): value is DatagramResetTokens {
  return typeof value === "function";
}

/** Whether a value is a {@link DatagramLink}: an object with its `connId` and `fail`. */
function isDatagramLink(value: unknown): value is DatagramLink {
  return (
    typeof value === "object" &&
    value !== null &&
    "connId" in value &&
    value.connId instanceof Uint8Array &&
    "fail" in value &&
    typeof value.fail === "function"
  );
}

/** A listen context's reset-token function, or `undefined`. */
export function datagramResetOf(
  context: object,
): DatagramResetTokens | undefined {
  if (!(DATAGRAM_RESET in context)) return undefined;
  const value = context[DATAGRAM_RESET];
  return isResetTokens(value) ? value : undefined;
}

/** A transport session's datagram link, or `undefined` on a stream transport. */
export function datagramLinkOf(
  session: object | undefined,
): DatagramLink | undefined {
  if (session === undefined || !(DATAGRAM_LINK in session)) return undefined;
  const link = session[DATAGRAM_LINK];
  return isDatagramLink(link) ? link : undefined;
}

/** A fresh connection id: 8 random bytes. */
export function newConnId(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(CONN_ID_BYTES));
}

/** The flags byte of a `RESET` datagram: bit 3 alone. */
const RESET_FLAGS = 0x08;

/** The bytes of a `RESET` datagram: the 48-byte header, the token, and 32 bytes the receiver ignores. */
export const RESET_DATAGRAM_BYTES = 48 + RESET_TOKEN_BYTES + 32;

/**
 * A `RESET` datagram for `connId`: a binary frame's header with only the
 * `RESET` flag and the connection id set, the token as its payload, and 32
 * random bytes where a tag would be, so it reads like any other datagram.
 */
export function encodeResetDatagram(
  connId: Uint8Array,
  token: Uint8Array,
): Uint8Array {
  if (connId.length !== CONN_ID_BYTES || token.length !== RESET_TOKEN_BYTES) {
    throw new RangeError(
      "encodeResetDatagram(): an 8-byte id, a 16-byte token",
    );
  }
  const bytes = new Uint8Array(RESET_DATAGRAM_BYTES);
  bytes[0] = 0x42;
  bytes[1] = 0x4a;
  bytes[2] = 1;
  bytes[3] = RESET_FLAGS;
  bytes.set(connId, 4);
  // fragCount 1, as in any frame.
  bytes[47] = 1;
  bytes.set(token, 48);
  crypto.getRandomValues(bytes.subarray(48 + RESET_TOKEN_BYTES));
  return bytes;
}

/**
 * The connection id and token of a `RESET` datagram, or `undefined` for
 * anything else. Checks the shape only: the token is verified against the
 * one the `welcome` carried.
 */
export function readResetDatagram(
  bytes: Uint8Array,
): { connId: Uint8Array; token: Uint8Array } | undefined {
  if (
    bytes.length !== RESET_DATAGRAM_BYTES ||
    bytes[0] !== 0x42 ||
    bytes[1] !== 0x4a ||
    bytes[2] !== 1 ||
    bytes[3] !== RESET_FLAGS
  ) {
    return undefined;
  }
  return {
    connId: bytes.slice(4, 12),
    token: bytes.slice(48, 48 + RESET_TOKEN_BYTES),
  };
}

/** The connection id of a binary datagram, read from its header, or `undefined` when it is too short to have one. */
export function connIdOf(bytes: Uint8Array): Uint8Array | undefined {
  return bytes.length >= 12 && bytes[0] === 0x42 && bytes[1] === 0x4a
    ? bytes.subarray(4, 12)
    : undefined;
}

/** A connection id as a map key: its 16 hex digits. */
export function connIdKey(connId: Uint8Array): string {
  let key = "";
  for (let index = 0; index < connId.length; index++) {
    key += (connId[index]! < 16 ? "0" : "") + connId[index]!.toString(16);
  }
  return key;
}

/**
 * The retransmission timeout of one direction, in RFC 6298's shape: a
 * smoothed round trip and its variation from fragments acknowledged on
 * their first sending, `RTO = SRTT + max(G, 4 * RTTVAR)` held between
 * {@link RTO_MIN_MS} and {@link RTO_MAX_MS}, doubled on each timeout until
 * the next measurement. Whole milliseconds throughout.
 */
export class RetransmitTimer {
  /** The smoothed round trip, or `-1` before the first sample. */
  #srtt = -1;
  /** Its variation. */
  #rttvar = 0;
  /** The timeout now. */
  #rto: number;
  /** The floor. */
  readonly #min: number;
  /** The ceiling. */
  readonly #max: number;

  constructor(
    /** The timings, when a test shortens them. */
    timing?: DatagramTiming,
  ) {
    this.#rto = timing?.rtoInitialMs ?? RTO_INITIAL_MS;
    this.#min = timing?.rtoMinMs ?? RTO_MIN_MS;
    this.#max = timing?.rtoMaxMs ?? RTO_MAX_MS;
  }

  /** The retransmission timeout now, in ms. */
  get rto(): number {
    return this.#rto;
  }

  /** Takes one round-trip sample, in ms, of a fragment acknowledged on its first sending. */
  sample(rtt: number): void {
    const r = rtt < 1 ? 1 : Math.round(rtt);
    if (this.#srtt < 0) {
      this.#srtt = r;
      this.#rttvar = r >> 1;
    } else {
      const delta = this.#srtt > r ? this.#srtt - r : r - this.#srtt;
      this.#rttvar = (3 * this.#rttvar + delta) >> 2;
      this.#srtt = (7 * this.#srtt + r) >> 3;
    }
    const rto = this.#srtt + Math.max(1, 4 * this.#rttvar);
    this.#rto = rto < this.#min ? this.#min : rto > this.#max ? this.#max : rto;
  }

  /** Doubles the timeout after one expired, up to the ceiling. */
  backOff(): void {
    this.#rto = Math.min(this.#max, this.#rto * 2);
  }
}
