/**
 * A QR code encoder, small enough for a page that shows one code: byte mode,
 * error correction level M, versions 1 to 10 (up to 213 bytes, room for an
 * `otpauth://` address with a long issuer and account name). The smallest
 * version that fits is chosen, and of the eight masks the one with the
 * lowest penalty, as ISO/IEC 18004 describes.
 *
 * The drawing order and the Reed-Solomon arithmetic follow Project Nayuki's
 * QR Code generator library, under the MIT License:
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the
 * following conditions:
 * - The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express
 *   or implied, including but not limited to the warranties of
 *   merchantability, fitness for a particular purpose and noninfringement.
 *   In no event shall the authors or copyright holders be liable for any
 *   claim, damages or other liability, whether in an action of contract,
 *   tort or otherwise, arising from, out of or in connection with the
 *   Software or the use or other dealings in the Software.
 *
 * Nothing runs at load; `encodeQr` is a pure function.
 */

/** A QR code: `size` × `size` modules, `true` for dark, row by row. */
export interface QrMatrix {
  /** Modules per side: `17 + 4 × version`. */
  readonly size: number;
  /** The version chosen, 1 to 10. */
  readonly version: number;
  /** The mask chosen, 0 to 7. */
  readonly mask: number;
  /** Each row's modules, top to bottom, left to right. */
  readonly modules: readonly (readonly boolean[])[];
}

/**
 * Level M's blocks per version, index `version - 1`: the error-correction
 * codewords per block and the number of blocks (ISO/IEC 18004 table 9).
 */
const ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26] as const;
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5] as const;

/** The highest version this encoder draws. */
export const QR_MAX_VERSION = 10;

/** The format bits' code for level M. */
const LEVEL_M_BITS = 0;

/** The codewords (data and error correction) a version holds. */
function rawCodewords(version: number): number {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    bits -= (25 * align - 10) * align - 55;
    if (version >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}

/** The data codewords a version holds at level M. */
function dataCodewords(version: number): number {
  return (
    rawCodewords(version) - ECC_PER_BLOCK[version - 1]! * BLOCKS[version - 1]!
  );
}

/** The centres of a version's alignment patterns, on each axis. */
function alignmentCentres(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const centres = [6];
  for (let position = size - 7; centres.length < count; position -= step) {
    centres.splice(1, 0, position);
  }
  return centres;
}

/** `x × y` in GF(2⁸) modulo x⁸ + x⁴ + x³ + x² + 1. */
function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** The Reed-Solomon generator polynomial of `degree`, its leading 1 left out. */
function rsDivisor(degree: number): number[] {
  const result = Array.from<number>({ length: degree }).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < degree) result[j] = result[j]! ^ result[j + 1]!;
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

/** The error-correction codewords of `data` for `divisor`. */
function rsRemainder(
  data: readonly number[],
  divisor: readonly number[],
): number[] {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < divisor.length; i++) {
      result[i] = result[i]! ^ gfMultiply(divisor[i]!, factor);
    }
  }
  return result;
}

/** The data codewords for `bytes` at `version`: mode, count, bytes, terminator and padding. */
function dataFor(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const append = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  append(0b0100, 4);
  append(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) append(byte, 8);
  const capacity = dataCodewords(version) * 8;
  append(0, Math.min(4, capacity - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) {
    append(pad, 8);
  }
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j]!;
    codewords.push(byte);
  }
  return codewords;
}

/** The data split into blocks, each given its error correction, then interleaved. */
function withErrorCorrection(
  data: readonly number[],
  version: number,
): number[] {
  const blockCount = BLOCKS[version - 1]!;
  const eccLength = ECC_PER_BLOCK[version - 1]!;
  const raw = rawCodewords(version);
  const shortBlocks = blockCount - (raw % blockCount);
  const shortLength = Math.floor(raw / blockCount);
  const divisor = rsDivisor(eccLength);
  const blocks: number[][] = [];
  for (let i = 0, start = 0; i < blockCount; i++) {
    const length = shortLength - eccLength + (i < shortBlocks ? 0 : 1);
    const block = data.slice(start, start + length);
    start += length;
    const ecc = rsRemainder(block, divisor);
    if (i < shortBlocks) block.push(0);
    blocks.push([...block, ...ecc]);
  }
  const result: number[] = [];
  for (let i = 0; i < blocks[0]!.length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortLength - eccLength || j >= shortBlocks) {
        result.push(blocks[j]![i]!);
      }
    }
  }
  return result;
}

/** A matrix being drawn: its modules and which of them are function patterns. */
class Canvas {
  readonly size: number;
  readonly modules: boolean[][];
  readonly fixed: boolean[][];

  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () =>
      Array.from<boolean>({ length: this.size }).fill(false),
    );
    this.fixed = Array.from({ length: this.size }, () =>
      Array.from<boolean>({ length: this.size }).fill(false),
    );
  }

  /** Sets a function module at column `x`, row `y`. */
  set(x: number, y: number, dark: boolean): void {
    this.modules[y]![x] = dark;
    this.fixed[y]![x] = true;
  }

  /** The finder, timing and alignment patterns, and space for the format and version bits. */
  drawPatterns(): void {
    const { size } = this;
    for (let i = 0; i < size; i++) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }
    for (const [cx, cy] of [
      [3, 3],
      [size - 4, 3],
      [3, size - 4],
    ] as const) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || x >= size || y < 0 || y >= size) continue;
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          this.set(x, y, distance !== 2 && distance !== 4);
        }
      }
    }
    const centres = alignmentCentres(this.version);
    const last = centres.length - 1;
    for (const [i, cx] of centres.entries()) {
      for (const [j, cy] of centres.entries()) {
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === last) ||
          (i === last && j === 0)
        ) {
          continue;
        }
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            this.set(
              cx + dx,
              cy + dy,
              Math.max(Math.abs(dx), Math.abs(dy)) !== 1,
            );
          }
        }
      }
    }
    this.drawFormat(0);
    this.drawVersion();
  }

  /** The 15 format bits (level M and `mask`), in both their places. */
  drawFormat(mask: number): void {
    const { size } = this;
    const data = (LEVEL_M_BITS << 3) | mask;
    let remainder = data;
    for (let i = 0; i < 10; i++) {
      remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    }
    const bits = ((data << 10) | remainder) ^ 0x5412;
    const bit = (i: number): boolean => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
    this.set(8, 7, bit(6));
    this.set(8, 8, bit(7));
    this.set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.set(8, size - 15 + i, bit(i));
    this.set(8, size - 8, true);
  }

  /** The 18 version bits, for version 7 and up. */
  drawVersion(): void {
    if (this.version < 7) return;
    let remainder = this.version;
    for (let i = 0; i < 12; i++) {
      remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    }
    const bits = (this.version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.set(a, b, dark);
      this.set(b, a, dark);
    }
  }

  /** The codewords, in the zigzag order, into every module not fixed. */
  drawCodewords(codewords: readonly number[]): void {
    const { size } = this;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vertical = 0; vertical < size; vertical++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vertical : vertical;
          if (!this.fixed[y]![x] && i < codewords.length * 8) {
            this.modules[y]![x] =
              ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
      }
    }
  }

  /** Flips every data module `mask` selects (applying it twice undoes it). */
  applyMask(mask: number): void {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (this.fixed[y]![x] || !masked(mask, x, y)) continue;
        this.modules[y]![x] = !this.modules[y]![x];
      }
    }
  }

  /** The penalty of the matrix as it stands (ISO/IEC 18004 §7.8.3). */
  penalty(): number {
    const { size, modules } = this;
    let total = 0;
    const line = (at: (i: number) => boolean): void => {
      let run = 0;
      let colour = false;
      const seen: boolean[] = [];
      for (let i = 0; i < size; i++) {
        const dark = at(i);
        seen.push(dark);
        if (i > 0 && dark === colour) {
          run++;
        } else {
          if (run >= 5) total += run - 2;
          colour = dark;
          run = 1;
        }
      }
      if (run >= 5) total += run - 2;
      // A finder-like 1:1:3:1:1 run with four light modules on one side.
      const padded = [
        false,
        false,
        false,
        false,
        ...seen,
        false,
        false,
        false,
        false,
      ];
      for (let i = 0; i + 11 <= padded.length; i++) {
        const core =
          padded[i + 4]! &&
          !padded[i + 5]! &&
          padded[i + 6]! &&
          padded[i + 7]! &&
          padded[i + 8]! &&
          !padded[i + 9]! &&
          padded[i + 10]!;
        if (!core) continue;
        const before =
          !padded[i]! && !padded[i + 1]! && !padded[i + 2]! && !padded[i + 3]!;
        const after =
          i + 15 <= padded.length &&
          !padded[i + 11]! &&
          !padded[i + 12]! &&
          !padded[i + 13]! &&
          !padded[i + 14]!;
        if (before || after) total += 40;
      }
    };
    for (let y = 0; y < size; y++) line((x) => modules[y]![x]!);
    for (let x = 0; x < size; x++) line((y) => modules[y]![x]!);
    let dark = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const here = modules[y]![x]!;
        if (here) dark++;
        if (
          x + 1 < size &&
          y + 1 < size &&
          here === modules[y]![x + 1] &&
          here === modules[y + 1]![x] &&
          here === modules[y + 1]![x + 1]
        ) {
          total += 3;
        }
      }
    }
    const all = size * size;
    total += (Math.ceil(Math.abs(dark * 20 - all * 10) / all) - 1) * 10;
    return total;
  }
}

/** Whether `mask` flips the module at column `x`, row `y`. */
function masked(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

/**
 * Encodes `text` (as UTF-8) into the smallest QR code of versions 1 to 10
 * at level M. Throws a `RangeError` for text over 213 bytes.
 */
export function encodeQr(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  const fits = (v: number): boolean =>
    4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(v) * 8;
  while (version <= QR_MAX_VERSION && !fits(version)) version++;
  if (version > QR_MAX_VERSION) {
    throw new RangeError(
      `encodeQr(): ${bytes.length} bytes is more than a version ${QR_MAX_VERSION} code at level M holds (213)`,
    );
  }
  const canvas = new Canvas(version);
  canvas.drawPatterns();
  canvas.drawCodewords(withErrorCorrection(dataFor(bytes, version), version));
  let best = 0;
  let lowest = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    canvas.applyMask(mask);
    canvas.drawFormat(mask);
    const penalty = canvas.penalty();
    if (penalty < lowest) {
      lowest = penalty;
      best = mask;
    }
    canvas.applyMask(mask);
  }
  canvas.applyMask(best);
  canvas.drawFormat(best);
  return {
    size: canvas.size,
    version,
    mask: best,
    modules: canvas.modules,
  };
}

/**
 * The dark modules of `matrix` as one SVG path (`M x y h1v1h-1z` per run of
 * a row), offset by `margin` modules of quiet zone on each side.
 */
export function qrPath(matrix: QrMatrix, margin = 4): string {
  const parts: string[] = [];
  for (const [y, row] of matrix.modules.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1]) end++;
      parts.push(
        `M${x + margin} ${y + margin}h${end - x + 1}v1h-${end - x + 1}z`,
      );
      x = end;
    }
  }
  return parts.join("");
}
