/**
 * The protocol core's AEAD seam: AES-256-GCM for sealed binary frames, and
 * HKDF-SHA256 to derive their keys.
 *
 * A sealed frame is encrypted and authenticated with AES-256-GCM under a
 * per-direction key (`binary.ts`). The cipher goes through {@link AesGcm}:
 * WebCrypto by default ({@link subtleAesGcm}), `node:crypto` injected by the
 * Bun-only host side (`host/aead.ts`), the same split as the MAC seam
 * (`mac.ts`). HKDF is two HMAC calls (RFC 5869), so it runs on the MAC seam
 * and needs no cipher of its own.
 *
 * Internal: not exported from `./remote`. Browser-safe.
 */

import type { HmacSha256 } from "./mac";
import { subtleHmacSha256, utf8 } from "./mac";

/** The length of an AES-256-GCM key, in bytes. */
export const AEAD_KEY_BYTES = 32;

/** The length of an AES-GCM nonce, in bytes: a 4-byte direction constant and the 8-byte packet number. */
export const AEAD_NONCE_BYTES = 12;

/** The length of an AES-GCM tag, in bytes. */
export const AEAD_TAG_BYTES = 16;

/** One AES-256-GCM key, ready to seal and open. */
export interface AeadCipher {
  /** Encrypts `plaintext` and authenticates it with `aad`: the ciphertext, then the 16-byte tag. */
  seal: (
    nonce: Uint8Array,
    plaintext: Uint8Array,
    aad: Uint8Array,
  ) => Uint8Array | Promise<Uint8Array>;
  /** Checks and decrypts `ciphertext` (its tag last): the plaintext, or `undefined` when it does not open. */
  open: (
    nonce: Uint8Array,
    ciphertext: Uint8Array,
    aad: Uint8Array,
  ) => Uint8Array | undefined | Promise<Uint8Array | undefined>;
}

/** Makes an {@link AeadCipher} for one 32-byte key. */
export type AesGcm = (key: Uint8Array) => AeadCipher | Promise<AeadCipher>;

/** A copy of some bytes in an `ArrayBuffer` of their own, as WebCrypto wants them. */
function own(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

/** AES-256-GCM through WebCrypto. Runs wherever WebCrypto does. */
export const subtleAesGcm: AesGcm = async (key) => {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    own(key),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  return {
    seal: async (nonce, plaintext, aad) =>
      new Uint8Array(
        await crypto.subtle.encrypt(
          {
            name: "AES-GCM",
            iv: own(nonce),
            additionalData: own(aad),
            tagLength: 128,
          },
          cryptoKey,
          own(plaintext),
        ),
      ),
    open: async (nonce, ciphertext, aad) => {
      try {
        return new Uint8Array(
          await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: own(nonce),
              additionalData: own(aad),
              tagLength: 128,
            },
            cryptoKey,
            own(ciphertext),
          ),
        );
      } catch {
        return undefined;
      }
    },
  };
};

/**
 * HKDF-SHA256 (RFC 5869) for one output block: extract with `salt`, expand
 * with `info`. `length` is at most 32, which is all the protocol needs.
 */
export async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length = 32,
  mac: HmacSha256 = subtleHmacSha256,
): Promise<Uint8Array> {
  if (!Number.isInteger(length) || length < 1 || length > 32) {
    throw new RangeError("hkdfSha256(): length is 1 to 32 bytes");
  }
  // An empty salt is a string of zeros as long as the hash (RFC 5869 2.2).
  const prk = await mac(salt.length === 0 ? new Uint8Array(32) : salt, ikm);
  const input = new Uint8Array(info.length + 1);
  input.set(info);
  input[info.length] = 1;
  const okm = await mac(prk, input);
  return okm.subarray(0, length);
}

/** The HKDF `info` for the key of frames a role sends. */
export function aeadInfo(dir: "g" | "e"): Uint8Array {
  return utf8(`bun-jobs/1 aead ${dir}`);
}
