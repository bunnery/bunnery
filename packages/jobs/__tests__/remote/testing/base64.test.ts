/**
 * The runtime adapters' base64 (`lib/remote/adapters/shared/base64.ts`): its
 * plain-code encoder and decoder, used where the platform has neither
 * `Uint8Array.fromBase64` nor `Buffer`, give the platform's answers.
 */
import { describe, expect, it } from "bun:test";
import {
  decodeBase64,
  encodeBase64,
  fromBase64,
  toBase64,
} from "../../../lib/remote/adapters/shared/base64";

/** Bytes of every length up to 70, and every byte value, from a fixed seed. */
function samples(): Uint8Array[] {
  let seed = 7;
  const out: Uint8Array[] = [Uint8Array.from({ length: 256 }, (_, i) => i)];
  for (let length = 0; length <= 70; length++) {
    out.push(
      Uint8Array.from({ length }, () => {
        seed = (seed * 1_103_515_245 + 12_345) & 0x7f_ff_ff_ff;
        return seed & 255;
      }),
    );
  }
  return out;
}

describe("the adapters' base64", () => {
  it("encodes as the platform does, padded", () => {
    for (const bytes of samples()) {
      expect(encodeBase64(bytes)).toBe(bytes.toBase64());
      expect(toBase64(bytes)).toBe(bytes.toBase64());
    }
  });

  it("decodes the platform's encoding, padded or not", () => {
    for (const bytes of samples()) {
      const text = bytes.toBase64();
      expect(decodeBase64(text)).toEqual(bytes);
      expect(decodeBase64(text.replace(/=+$/, ""))).toEqual(bytes);
      expect(fromBase64(text)).toEqual(bytes);
    }
  });

  it("encodes a view at its own offset, not its buffer's start", () => {
    const whole = Uint8Array.from([1, 2, 3, 4, 5, 6]);
    const view = whole.subarray(2, 5);
    expect(encodeBase64(view)).toBe(view.toBase64());
    expect(toBase64(view)).toBe(Uint8Array.from([3, 4, 5]).toBase64());
  });

  it("refuses text that is not base64, as the platform does", () => {
    for (const text of ["a", "ab$d", "abc-", "*"]) {
      expect(() => Uint8Array.fromBase64(text)).toThrow(SyntaxError);
      expect(() => decodeBase64(text)).toThrow(SyntaxError);
    }
  });
});
