/** `publicKeys()`: a route that hands out the current public key. */
import type { RouterMiddlewareHandler } from "@bunnery/common";
import type { Decryptor } from "../server/decryptor";
import { internalsOf } from "../server/decryptor";

/**
 * A handler for a GET route that answers the current public key, for a
 * frontend that does not have it built in:
 *
 * ```ts
 * app.get("/encryption-keys", publicKeys(decryptor)); // { "publicKeys": ["bxp1.…"] }
 * ```
 *
 * Whoever can change this reply on its way to the browser can put their own
 * key in it, and read what is encrypted with it. A key built into the
 * frontend cannot be changed that way.
 *
 * @param decryptor What `createDecryptor()` returned.
 * @throws {TypeError} for a decryptor made by something else.
 */
export function publicKeys(decryptor: Decryptor): RouterMiddlewareHandler {
  const { publicKey } = internalsOf(decryptor, "publicKeys");
  return async (_req, res) => {
    const keys = { publicKeys: [await publicKey()] };
    // Asked again each time: a cached copy would outlive a rotation.
    res.setHeader("Cache-Control", "no-cache");
    res.json(keys);
  };
}
