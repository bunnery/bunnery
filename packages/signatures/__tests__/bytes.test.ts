/**
 * The base64 helpers, on the platform's encoder (Bun, browsers since 2025)
 * and on the fallback older browsers take, which the tests reach by hiding
 * the platform's for a moment. Both must give the same answers.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { fromBase64, fromBase64Url, toBase64, toBase64Url } from "../lib/bytes";

/** The platform's decoder, which the tests hide. */
interface Native {
  /** `Uint8Array.fromBase64`. */
  fromBase64?: unknown;
}
/** The platform's encoder, which the tests hide. */
interface NativeProto {
  /** `Uint8Array.prototype.toBase64`. */
  toBase64?: unknown;
}
const decoder = Uint8Array as unknown as Native;
const encoder = Uint8Array.prototype as unknown as NativeProto;
const saved = { from: decoder.fromBase64, to: encoder.toBase64 };

afterEach(() => {
  decoder.fromBase64 = saved.from;
  encoder.toBase64 = saved.to;
});

/** Runs `check` on the platform's encoder, then on the fallback. */
function both(check: () => void): void {
  expect(typeof saved.from).toBe("function");
  check();
  decoder.fromBase64 = undefined;
  encoder.toBase64 = undefined;
  check();
}

const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) & 0xff);

describe("base64", () => {
  it("round-trips, padded, with or without the padding read back", () => {
    both(() => {
      expect(toBase64(new Uint8Array([0xfb, 0xff]))).toBe("+/8=");
      expect(fromBase64("+/8=")).toEqual(new Uint8Array([0xfb, 0xff]));
      expect(fromBase64("+/8")).toEqual(new Uint8Array([0xfb, 0xff]));
      expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    });
  });

  it("refuses another character or an impossible length", () => {
    both(() => {
      expect(fromBase64("-_8=")).toBeUndefined();
      expect(fromBase64("ab c")).toBeUndefined();
      expect(fromBase64("abcde")).toBeUndefined();
      expect(fromBase64("a=bc")).toBeUndefined();
    });
  });
});

describe("base64url", () => {
  it("round-trips without padding", () => {
    both(() => {
      expect(toBase64Url(new Uint8Array([0xfb, 0xff]))).toBe("-_8");
      expect(fromBase64Url("-_8")).toEqual(new Uint8Array([0xfb, 0xff]));
      expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
    });
  });

  it("refuses padding, the other alphabet and spare bits, so one value has one spelling", () => {
    both(() => {
      expect(fromBase64Url("-_8=")).toBeUndefined();
      expect(fromBase64Url("+/8")).toBeUndefined();
      expect(fromBase64Url("-_9")).toBeUndefined();
      expect(fromBase64Url("abcde")).toBeUndefined();
    });
  });
});
