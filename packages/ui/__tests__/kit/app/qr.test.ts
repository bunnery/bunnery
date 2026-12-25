/**
 * The kit's QR encoder (`app/kit/qr.ts`): every module equal to recorded
 * vectors from an independent encoder (qrcode 1.5.4, MIT) at the same
 * version and mask, for versions 1 to 10 and UTF-8 text; the version is the
 * smallest that fits; too much text is refused; and the SVG path draws
 * exactly the dark modules. A negative control shows the comparison catches
 * one flipped module.
 */
import { describe, expect, it } from "bun:test";
import { encodeQr, qrPath, QR_MAX_VERSION } from "../../../app/kit/qr";
import vectors from "./fixtures/qr-vectors.json";

/** A matrix's rows as strings of `0` and `1`. */
function rowsOf(modules: readonly (readonly boolean[])[]): string[] {
  return modules.map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));
}

/** The rows of `got` that differ from `want`, by index. */
function differing(got: readonly string[], want: readonly string[]): number[] {
  const rows: number[] = [];
  for (let i = 0; i < Math.max(got.length, want.length); i++) {
    if (got[i] !== want[i]) rows.push(i);
  }
  return rows;
}

describe("encodeQr()", () => {
  it("covers versions 1 to 10 in its vectors", () => {
    expect(
      [...new Set(vectors.vectors.map((vector) => vector.version))].toSorted(
        (a, b) => a - b,
      ),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  for (const vector of vectors.vectors) {
    it(`draws ${JSON.stringify(vector.text.slice(0, 24))}… (${new TextEncoder().encode(vector.text).length} bytes) as the reference does`, () => {
      const matrix = encodeQr(vector.text);
      expect(matrix.version).toBe(vector.version);
      expect(matrix.mask).toBe(vector.mask);
      expect(matrix.size).toBe(17 + 4 * vector.version);
      expect(differing(rowsOf(matrix.modules), vector.rows)).toEqual([]);
    });
  }

  it("negative control: one flipped module is caught", () => {
    const vector = vectors.vectors[3]!;
    const rows = rowsOf(encodeQr(vector.text).modules);
    const row = rows[10]!;
    rows[10] = `${row.slice(0, 12)}${row[12] === "1" ? "0" : "1"}${row.slice(13)}`;
    expect(differing(rows, vector.rows)).toEqual([10]);
  });

  it("picks the smallest version that fits", () => {
    expect(encodeQr("x".repeat(14)).version).toBe(1);
    expect(encodeQr("x".repeat(15)).version).toBe(2);
    expect(encodeQr("x".repeat(213)).version).toBe(QR_MAX_VERSION);
  });

  it("refuses more than a version 10 code holds", () => {
    expect(() => encodeQr("x".repeat(214))).toThrow(RangeError);
    expect(() => encodeQr("é".repeat(107))).toThrow(/214 bytes/);
  });
});

describe("qrPath()", () => {
  it("draws every dark module once, offset by the quiet zone", () => {
    const matrix = encodeQr(
      "otpauth://totp/Example:jane@example.com?secret=JBSWY3DPEHPK3PXP",
    );
    const path = qrPath(matrix, 4);
    const drawn = new Set<string>();
    for (const [, x, y, width] of path.matchAll(
      /M(\d+) (\d+)h(\d+)v1h-\d+z/g,
    )) {
      for (let i = 0; i < Number(width); i++) {
        drawn.add(`${Number(x) - 4 + i},${Number(y) - 4}`);
      }
    }
    const dark = new Set<string>();
    for (const [y, row] of matrix.modules.entries()) {
      for (const [x, on] of row.entries()) if (on) dark.add(`${x},${y}`);
    }
    expect(drawn.size).toBe(dark.size);
    expect([...drawn].every((cell) => dark.has(cell))).toBe(true);
    expect(path).toStartWith("M4 4h7v1h-7z");
  });
});
