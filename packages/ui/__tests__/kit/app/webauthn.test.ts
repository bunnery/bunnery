/**
 * The kit's passkey helpers' base64url (`app/kit/webauthn.ts`): bytes and
 * text round-trip for every length remainder, padding is never written, and
 * the URL-safe alphabet is used both ways, against `Buffer`'s own base64url
 * as the reference.
 */
import { Buffer } from "node:buffer";
import { describe, expect, it } from "bun:test";
import { fromBase64Url, toBase64Url } from "../../../app/kit/webauthn";

describe("the passkey helpers' base64url", () => {
  for (const length of [0, 1, 2, 3, 4, 5, 31, 32, 33]) {
    it(`round-trips ${length} bytes as Buffer's base64url does`, () => {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 97 + 251) % 256);
      const text = toBase64Url(bytes);
      expect(text).toBe(Buffer.from(bytes).toString("base64url"));
      expect(text).not.toContain("=");
      expect([...new Uint8Array(fromBase64Url(text))]).toEqual([...bytes]);
    });
  }

  it("reads the URL-safe alphabet (- and _), and writes it", () => {
    expect([...new Uint8Array(fromBase64Url("-_8"))]).toEqual([251, 255]);
    expect(toBase64Url(new Uint8Array([251, 255]))).toBe("-_8");
  });

  it("negative control: plain base64 of the same bytes differs", () => {
    expect(Buffer.from([251, 255]).toString("base64")).not.toBe(
      toBase64Url(new Uint8Array([251, 255])),
    );
  });
});
