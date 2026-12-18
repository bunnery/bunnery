/**
 * base64url: the platform's encoder and decoder where there are some, the
 * package's own code where there are none (browsers before 2025), and the
 * same answer from both. Each case runs twice, the second time with
 * `Uint8Array.fromBase64` and `Uint8Array.prototype.toBase64` removed, and
 * both are held to the decoder this package shipped before it used the
 * platform's: one spelling per message, so padding, spaces, the other
 * alphabet's characters, an impossible length and spare bits in the last
 * character are all refused, by both.
 */
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "bun:test";
import { fromBase64Url, toBase64Url } from "../lib/bytes";

/** The decoder before the platform's was used, kept as the reference. */
function reference(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[\w-]*$/.test(text) || text.length % 4 === 1) return undefined;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  const tail = out.subarray(out.length - (out.length % 3));
  const spelled = btoa(String.fromCharCode(...tail))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return spelled === text.slice(text.length - (text.length % 4))
    ? out
    : undefined;
}

const NATIVE_DECODE = Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64");
const NATIVE_ENCODE = Object.getOwnPropertyDescriptor(
  Uint8Array.prototype,
  "toBase64",
);

/** How often the platform's decoder and encoder were called. */
const calls = { decode: 0, encode: 0 };

/** The platform's base64 as it is, counted, or removed (`false`). */
function platform(present: boolean): void {
  for (const [target, key, descriptor, kind] of [
    [Uint8Array, "fromBase64", NATIVE_DECODE, "decode"],
    [Uint8Array.prototype, "toBase64", NATIVE_ENCODE, "encode"],
  ] as const) {
    if (!present) {
      Reflect.deleteProperty(target, key);
      continue;
    }
    const native = descriptor!.value as (...args: unknown[]) => unknown;
    Object.defineProperty(target, key, {
      ...descriptor,
      value(this: unknown, ...args: unknown[]) {
        calls[kind]++;
        return native.apply(this, args);
      },
    });
  }
}

afterEach(() => {
  Object.defineProperty(Uint8Array, "fromBase64", NATIVE_DECODE!);
  // eslint-disable-next-line no-extend-native -- puts back the platform's own method.
  Object.defineProperty(Uint8Array.prototype, "toBase64", NATIVE_ENCODE!);
});

/** Text that is or is not base64url, chosen to sit near every rule. */
const CASES = [
  "",
  "A",
  "AA",
  "AAA",
  "AAAA",
  "AAAAA",
  "QQ",
  "QR",
  "QQ==",
  "QQ=",
  "QUI",
  "QUJ",
  "QUI=",
  "QUJD",
  "QUJD=",
  "QUJ=D",
  "QU I",
  " QUJD",
  "QUJD\n",
  "QU\tJD",
  "QUJD\f",
  "Q\rUJD",
  "+/",
  "-_",
  "a+b/",
  "__--",
  "é",
  "QUJ\u0000",
  "QUJ ",
  "QUJ　",
  "QUJ.",
  "QUJ*",
  "A===",
  "====",
  "AA==AA",
  "QUJD    ",
  "QU JD\n\n\n",
  "QUJDQQ==",
  "QUJDQUI=",
];

/** Characters the fuzz draws from: the alphabet and its near misses. */
const FUZZ =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/= \n\t.é\u0000";

/** Random text from {@link FUZZ}, up to 24 characters. */
function fuzz(): string {
  const length = Math.floor(Math.random() * 25);
  let text = "";
  for (let i = 0; i < length; i++)
    text += FUZZ[Math.floor(Math.random() * FUZZ.length)];
  return text;
}

/** Valid messages, and each with its last character changed. */
function messages(): string[] {
  const out: string[] = [];
  for (let length = 0; length < 200; length++) {
    const text = toBase64Url(randomBytes(length));
    out.push(text);
    if (text.length > 0)
      for (const last of ["A", "B", "g", "w", "-", "_", "="])
        out.push(text.slice(0, -1) + last);
  }
  return out;
}

describe.each([
  ["the platform's base64", true],
  ["the package's own base64", false],
] as const)("with %s", (_, present) => {
  it("decodes as the reference does: the chosen cases", () => {
    platform(present);
    const before = calls.decode;
    for (const text of CASES)
      expect(fromBase64Url(text)).toEqual(reference(text));
    expect(calls.decode > before).toBe(present);
  });

  it("decodes as the reference does: valid messages and near misses", () => {
    platform(present);
    for (const text of messages())
      expect(fromBase64Url(text)).toEqual(reference(text));
  });

  it("decodes as the reference does: random text", () => {
    platform(present);
    for (let i = 0; i < 20_000; i++) {
      const text = fuzz();
      expect([text, fromBase64Url(text)]).toEqual([text, reference(text)]);
    }
  });

  it("encodes every length the same, without padding", () => {
    platform(present);
    const before = calls.encode;
    for (let length = 0; length < 300; length++) {
      const bytes = randomBytes(length);
      const text = toBase64Url(bytes);
      expect(text).toBe(
        Buffer.from(bytes).toString("base64url").replaceAll("=", ""),
      );
      expect(fromBase64Url(text)).toEqual(new Uint8Array(bytes));
    }
    expect(calls.encode > before).toBe(present);
  });

  it("encodes and decodes a large message", () => {
    platform(present);
    // Past the 32 KiB pieces the package's own encoder works in.
    const bytes = randomBytes(100_000);
    const text = toBase64Url(bytes);
    expect(text).toBe(Buffer.from(bytes).toString("base64url"));
    expect(fromBase64Url(text)).toEqual(new Uint8Array(bytes));
    expect(fromBase64Url(`${text}=`)).toBeUndefined();
    const spaced = `${text.slice(0, 5000)} ${text.slice(5000)}`;
    expect(fromBase64Url(spaced)).toBeUndefined();
  });
});
