/**
 * What the encryption page (`encryption-page.ts`) runs in the browser, bundled
 * by `encryption.ts` on the first request. The page imports it from its inline
 * script, so this file needs no DOM types and the rest of the page no build.
 *
 * It holds no key: the page passes the public one, and the private one never
 * leaves the server.
 */
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { openRoom, sealedRoom } from "./encryption-contract";

/** The page's two ways to send: in plain text and encrypted. */
export function connect(origin: string, publicKey: string) {
  const encryptor = createEncryptor({ publicKeys: publicKey });
  const api = createClient({ baseUrl: origin });
  return {
    /** `fetch`, with the request and its reply encrypted. */
    secureFetch: encryptedFetch(encryptor),
    /** The channel `id`, in plain text. */
    open: (id: string) => channel(api, openRoom, { params: { id } }),
    /** The channel `id`, encrypted. */
    sealed: (id: string) =>
      channel(api, sealedRoom, { params: { id }, encryptor }),
  };
}
