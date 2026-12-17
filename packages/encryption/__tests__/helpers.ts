/** What the encryption tests share. */
import type { Decryptor, EncryptionKeys } from "../lib/server";
import { Buffer } from "node:buffer";
import { fromBase64Url, toBase64Url } from "../lib/bytes";
import { DecryptionError } from "../lib/index";
import { generateEncryptionKeys } from "../lib/server";

/** A pair named `id`. */
export function pair(id = "test"): EncryptionKeys {
  return generateEncryptionKeys({ id });
}

/** Bytes of a hex string. */
export function hex(text: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(text, "hex"));
}

/** Hex of some bytes. */
export function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** A message's bytes. */
export function bytesOf(message: string): Uint8Array<ArrayBuffer> {
  return fromBase64Url(message)!;
}

/** A message from bytes. */
export function textOf(bytes: Uint8Array): string {
  return toBase64Url(bytes);
}

/** The code decrypting `message` fails with, or `"opened"`. */
export async function outcome(
  decryptor: Decryptor,
  message: string,
  purpose = "test",
): Promise<string> {
  try {
    await decryptor.decrypt(message, { purpose });
    return "opened";
  } catch (error) {
    if (error instanceof DecryptionError) return error.code;
    throw error;
  }
}

/**
 * Runs `body` as on a platform without ML-KEM, such as Safari today: the
 * encryptor then uses X25519 alone.
 */
export async function withoutMlKem<T>(body: () => Promise<T>): Promise<T> {
  Object.defineProperty(crypto.subtle, "encapsulateBits", {
    value: undefined,
    configurable: true,
  });
  try {
    return await body();
  } finally {
    Reflect.deleteProperty(crypto.subtle, "encapsulateBits");
  }
}
