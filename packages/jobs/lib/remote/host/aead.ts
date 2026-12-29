/**
 * The host side of the AEAD seam: AES-256-GCM through `node:crypto`.
 *
 * Bun-only, outside the browser-safe graph of `./remote`, like `mac.ts`
 * beside it. The worker side and `./remote/serve` inject it in place of
 * WebCrypto's (`../aead.ts`): synchronous, and with no key import per call.
 * Same bytes as WebCrypto, pinned by the binary-frame vectors.
 */

import type { AesGcm } from "../aead";
import { createCipheriv, createDecipheriv } from "node:crypto";
import { AEAD_TAG_BYTES } from "../aead";

/** AES-256-GCM through `node:crypto`. */
export const nodeAesGcm: AesGcm = (key) => {
  const secret = new Uint8Array(key);
  return {
    seal: (nonce, plaintext, aad) => {
      const cipher = createCipheriv("aes-256-gcm", secret, nonce, {
        authTagLength: AEAD_TAG_BYTES,
      });
      cipher.setAAD(aad);
      const head = cipher.update(plaintext);
      const tail = cipher.final();
      const tag = cipher.getAuthTag();
      const out = new Uint8Array(head.length + tail.length + tag.length);
      out.set(head, 0);
      out.set(tail, head.length);
      out.set(tag, head.length + tail.length);
      return out;
    },
    open: (nonce, ciphertext, aad) => {
      if (ciphertext.length < AEAD_TAG_BYTES) {
        return undefined;
      }
      const body = ciphertext.subarray(0, ciphertext.length - AEAD_TAG_BYTES);
      const tag = ciphertext.subarray(ciphertext.length - AEAD_TAG_BYTES);
      try {
        const decipher = createDecipheriv("aes-256-gcm", secret, nonce, {
          authTagLength: AEAD_TAG_BYTES,
        });
        decipher.setAuthTag(tag);
        decipher.setAAD(aad);
        const head = decipher.update(body);
        const tail = decipher.final();
        const out = new Uint8Array(head.length + tail.length);
        out.set(head, 0);
        out.set(tail, head.length);
        return out;
      } catch {
        return undefined;
      }
    },
  };
};
