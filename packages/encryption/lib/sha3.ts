/**
 * SHA3-256 of one short block: the last step of the hybrid key exchange.
 * Browsers with ML-KEM have no SHA-3 of their own (Chrome 158), and this
 * input always fits one block, so it is one run of the permutation. The
 * server uses `node:crypto`; a test holds the two equal.
 */

/** The bytes one block takes, its padding included. */
const RATE = 136;

/** SHA3-256's output, in bytes. */
const HASH_LENGTH = 32;

/** `value` rotated left by `by` bits, as 64 bits. */
function rotate(value: bigint, by: bigint): bigint {
  return BigInt.asUintN(64, (value << by) | (value >> (64n - by)));
}

/** SHA3-256 of `input`, which must be shorter than {@link RATE} bytes. */
export function sha3(input: Uint8Array): Uint8Array<ArrayBuffer> {
  if (input.length >= RATE) throw new RangeError("sha3() takes one block");
  const bytes = new Uint8Array(200);
  bytes.set(input);
  bytes[input.length] ^= 0x06;
  bytes[RATE - 1] ^= 0x80;
  // Lanes are little-endian, as is every platform with WebCrypto.
  const lanes = new BigUint64Array(bytes.buffer);
  let lfsr = 1;
  for (let round = 0; round < 24; round++) {
    // Theta.
    const parity = [0, 1, 2, 3, 4].map(
      (x) =>
        lanes[x] ^ lanes[x + 5] ^ lanes[x + 10] ^ lanes[x + 15] ^ lanes[x + 20],
    );
    for (let at = 0; at < 25; at++)
      lanes[at] ^= parity[(at + 4) % 5] ^ rotate(parity[(at + 1) % 5], 1n);
    // Rho and pi.
    let [x, y, moving] = [1, 0, lanes[1]];
    for (let step = 1; step < 25; step++) {
      [x, y] = [y, (2 * x + 3 * y) % 5];
      const next = lanes[x + 5 * y];
      lanes[x + 5 * y] = rotate(moving, BigInt(((step * (step + 1)) / 2) % 64));
      moving = next;
    }
    // Chi.
    for (let row = 0; row < 25; row += 5) {
      const before = lanes.slice(row, row + 5);
      for (let at = 0; at < 5; at++)
        lanes[row + at] =
          before[at] ^ (~before[(at + 1) % 5] & before[(at + 2) % 5]);
    }
    // Iota: the round constants, from their shift register.
    for (let bit = 0; bit < 7; bit++) {
      lfsr = ((lfsr << 1) ^ ((lfsr >> 7) * 0x71)) % 256;
      if (lfsr & 2) lanes[0] ^= 1n << BigInt((1 << bit) - 1);
    }
  }
  return bytes.slice(0, HASH_LENGTH);
}
