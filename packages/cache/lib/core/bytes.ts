/**
 * A copy of `bytes` in memory of its own, as a plain `Uint8Array`.
 *
 * `bytes.slice()` is not a copy when `bytes` is a Node `Buffer` (what
 * `crypto.randomBytes`, `Buffer.from` and many drivers and codecs return):
 * `Buffer.prototype.slice` answers a view of the same memory, so a write
 * through either side reaches the other. `new Uint8Array(view)` always copies.
 */
export function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

/**
 * `bytes` as a view over an `ArrayBuffer`, the input Bun's compressors take:
 * the same memory, not a copy, unless it lies in a `SharedArrayBuffer`,
 * which is copied.
 */
export function arrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const buffer = bytes.buffer;
  return buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}
