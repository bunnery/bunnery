/** Byte helpers that run in a browser and in Bun alike. */

const BASE64URL = /^[\w-]*$/;

/** UTF-8 bytes of `text`. */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  // Copied for its type: the platform's says the buffer may be a shared one.
  return new Uint8Array(new TextEncoder().encode(text));
}

/** `parts` joined into one new array. */
export function concat(
  ...parts: readonly Uint8Array[]
): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** `value` as two big-endian bytes. */
export function u16(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([value >>> 8, value & 0xff]);
}

/** `value` as four big-endian bytes. */
export function u32(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    value >>> 24,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

/** Unpadded base64url. Built in pieces: a large array is too many arguments for one call. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
 * The bytes of unpadded base64url, or `undefined` when `text` is not exactly
 * that: another character, padding, an impossible length, or spare bits set
 * in the last character (so one message has one spelling).
 */
export function fromBase64Url(
  text: string,
): Uint8Array<ArrayBuffer> | undefined {
  if (!BASE64URL.test(text) || text.length % 4 === 1) return undefined;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  // Only the last, partial group can hold spare bits.
  const tail = out.subarray(out.length - (out.length % 3));
  return toBase64Url(tail) === text.slice(text.length - (text.length % 4))
    ? out
    : undefined;
}
