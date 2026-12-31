import { createClient } from "@bunnery/client";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { createApi } from "./index";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

/**
 * The typed client, encrypting the routes the generated map marks
 * `encrypted: true` (those behind `encryptedRoute()`, such as
 * `POST /secure/echo`) and opening their answers. It loads the app's public
 * key from `GET /encryption-keys` on first use; a key built into the
 * frontend (`ENCRYPTION_PUBLIC_KEY`, which `keygen` prints) is safer where
 * whoever serves the page could also change that answer.
 */
export function createEncryptedApi(
  baseUrl: string,
  fetch?: (request: Request) => Promise<Response>,
) {
  const plain = createApi(baseUrl, fetch);
  const encryptor = createEncryptor({
    publicKeys: async () => {
      const keys = await plain.get("/encryption-keys");
      if (!keys.ok)
        throw new Error(`GET /encryption-keys answered ${keys.status}`);
      return keys.data.publicKeys;
    },
  });
  return createClient<Routes>({
    baseUrl,
    manifest,
    middleware: [encryptRoutes(encryptor, { manifest })],
    ...(fetch ? { fetch } : {}),
  });
}
