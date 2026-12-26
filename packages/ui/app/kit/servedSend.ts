/**
 * What a served page that encrypts loads at its first request, as one chunk:
 * `@bunnery/encryption`'s `createEncryptor()` and the kit's request wrapper.
 * `servedEncryptor.ts` imports it on demand, so a page that encrypts nothing
 * never fetches it. Nothing runs at load.
 */
import type { ServedEncryption } from "./servedEncryption";
import { createEncryptor } from "@bunnery/encryption";

export { mountFetch } from "./mountFetch";

/** The encryptor for a served config's `encryption`. */
export function encryptorFor({ publicKeys, audience }: ServedEncryption) {
  return createEncryptor(
    audience === undefined ? { publicKeys } : { publicKeys, audience },
  );
}
