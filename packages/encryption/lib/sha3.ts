/**
 * SHA3-256 of one short block: the last step of the hybrid key exchange.
 * Browsers with ML-KEM have no SHA-3 of their own (Chrome 158), and this
 * input always fits one block, so it is one run of the permutation. The
 * server uses `node:crypto`; tests hold the two equal, and the permutation
 * to the FIPS 202 vectors, several blocks long included.
 *
 * Each 64-bit lane is two 32-bit words, low word first, as other JavaScript
 * implementations keep them: integer arithmetic the engine runs at full
 * speed: about 17 µs a call under the JIT, where `BigInt` lanes took 340.
 */

/** The bytes one block takes, its padding included. */
const RATE = 136;

/** SHA3-256's output, in bytes. */
const HASH_LENGTH = 32;

/** Keccak-f[1600] on `state`: 25 lanes as 50 words, low word first. */
export function permute(state: Int32Array): void {
  // Theta's column parities, then one row of chi's input.
  const words = new Int32Array(10);
  let lfsr = 1;
  for (let round = 0; round < 24; round++) {
    // Theta: each column's parity, then into each word the parity of the
    // column before it and that of the column after it rotated by one bit.
    // Word w ^ 1 is the other half of word w's lane.
    words.fill(0);
    for (let at = 0; at < 50; at++) words[at % 10] ^= state[at];
    for (let at = 0; at < 50; at++) {
      const after = (at + 2) % 10;
      state[at] ^=
        words[(at + 8) % 10] ^
        ((words[after] << 1) | (words[after ^ 1] >>> 31));
    }
    // Rho and pi: the lane at (x, y) moves on, rotated, to (y, 2x + 3y).
    let x = 1;
    let y = 0;
    let low = state[2];
    let high = state[3];
    for (let step = 1; step < 25; step++) {
      const next = (2 * x + 3 * y) % 5;
      x = y;
      y = next;
      const at = 2 * (x + 5 * y);
      const nextLow = state[at];
      const nextHigh = state[at + 1];
      // JavaScript shifts by the count's low five bits, so a rotation past
      // 32 bits (by >> 5 is 1) is the same two words with their places
      // swapped. No rotation is 0 or 32 bits, where a shift by 32 - by would
      // be one by 0.
      const by = ((step * (step + 1)) / 2) % 64;
      const swap = by >> 5;
      state[at + swap] = (low << by) | (high >>> (32 - by));
      state[at + 1 - swap] = (high << by) | (low >>> (32 - by));
      low = nextLow;
      high = nextHigh;
    }
    // Chi.
    for (let row = 0; row < 50; row += 10) {
      for (let at = 0; at < 10; at++) words[at] = state[row + at];
      for (let at = 0; at < 10; at++)
        state[row + at] =
          words[at] ^ (~words[(at + 2) % 10] & words[(at + 4) % 10]);
    }
    // Iota: the round constants, from their shift register. They set bits
    // 2^j - 1 of the first lane: bit 63, from j = 6, is bit 31 of its high
    // word (j / 6 is 1 only there), where a shift by 63 is one by 31.
    for (let bit = 0; bit < 7; bit++) {
      lfsr = ((lfsr << 1) ^ ((lfsr >> 7) * 0x71)) % 256;
      if (lfsr & 2) state[(bit / 6) | 0] ^= 1 << ((1 << bit) - 1);
    }
  }
}

/** SHA3-256 of `input`, which must be shorter than {@link RATE} bytes. */
export function sha3(input: Uint8Array): Uint8Array<ArrayBuffer> {
  if (input.length >= RATE) throw new RangeError("sha3() takes one block");
  const bytes = new Uint8Array(200);
  bytes.set(input);
  bytes[input.length] ^= 0x06;
  bytes[RATE - 1] ^= 0x80;
  // Lanes are little-endian, as is every platform with WebCrypto.
  permute(new Int32Array(bytes.buffer));
  return bytes.slice(0, HASH_LENGTH);
}
