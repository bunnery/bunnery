/** Byte helpers that run in a browser and in Bun alike. */

const BASE64URL = /^[\w-]*$/;
const BASE64 = /^[A-Z\d+/]*={0,2}$/i;

/** Options for the platform's base64url encoder and decoder: each reads only its own. */
const BASE64URL_OPTIONS = { alphabet: "base64url", omitPadding: true } as const;

/** The platform's base64 decoder, which browsers before 2025 lack. */
type Decoder = typeof Uint8Array & {
  fromBase64?: (
    text: string,
    options?: { alphabet?: "base64" | "base64url" },
  ) => Uint8Array<ArrayBuffer>;
};

/** The platform's base64 encoder, which browsers before 2025 lack. */
type Encoder = Uint8Array & {
  toBase64?: (options?: {
    alphabet?: "base64" | "base64url";
    omitPadding?: boolean;
  }) => string;
};

const ENCODER = new TextEncoder();

/** UTF-8 bytes of `text`. */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  // Copied for its type: the platform's says the buffer may be a shared one.
  return new Uint8Array(ENCODER.encode(text));
}

/** `bytes` as a binary string, one character per byte, built in pieces: a large array is too many arguments for one call. */
function binaryOf(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return binary;
}

/** Padded base64 (RFC 4648 §4), as a Structured Fields byte sequence holds it. */
export function toBase64(bytes: Uint8Array): string {
  const native: Encoder = bytes;
  if (native.toBase64) return native.toBase64();
  return btoa(binaryOf(bytes));
}

/** Unpadded base64url (RFC 4648 §5), as JOSE and RFC 7638 write it. */
export function toBase64Url(bytes: Uint8Array): string {
  const native: Encoder = bytes;
  if (native.toBase64) return native.toBase64(BASE64URL_OPTIONS);
  return btoa(binaryOf(bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
 * The bytes of base64, padded or not, or `undefined` when `text` holds any
 * other character or has an impossible length.
 */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!BASE64.test(text) || text.length % 4 === 1) return undefined;
  const native: Decoder = Uint8Array;
  try {
    if (native.fromBase64) return native.fromBase64(text);
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The bytes of unpadded base64url, or `undefined` when `text` is not exactly
 * that: another character, padding, an impossible length, or spare bits set
 * in the last character (so one value has one spelling).
 */
export function fromBase64Url(
  text: string,
): Uint8Array<ArrayBuffer> | undefined {
  if (!BASE64URL.test(text) || text.length % 4 === 1) return undefined;
  const native: Decoder = Uint8Array;
  let out: Uint8Array<ArrayBuffer>;
  try {
    out = native.fromBase64
      ? native.fromBase64(text, { alphabet: "base64url" })
      : Uint8Array.from(
          atob(text.replaceAll("-", "+").replaceAll("_", "/")),
          (char) => char.charCodeAt(0),
        );
  } catch {
    return undefined;
  }
  // Only the last, partial group can hold spare bits.
  const tail = out.subarray(out.length - (out.length % 3));
  return toBase64Url(tail) === text.slice(text.length - (text.length % 4))
    ? out
    : undefined;
}

/** Whether every character of `text` is printable ASCII (0x20 to 0x7E). */
export function isPrintableAscii(text: string): boolean {
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}
