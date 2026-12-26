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
