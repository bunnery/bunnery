import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import type { SecurityApiOptions } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import type { BunHttpAdapter } from "@bunnery/common";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });

/** Mounts the security API on `app`, with its bans encrypted. */
export function mountSecurityApi(
  app: BunHttpAdapter,
  options: Omit<SecurityApiOptions, "basePath" | "encrypted">,
) {
  const api = createSecurityApi({
    ...options,
    basePath: "/admin/security-api",
    // Only the bans go through encryptedRoute below: mark only them.
    encrypted: { paths: ["/bans", "/bans/{id}"] },
  });
  const replay = { store: memoryReplayStore() };
  app.use(`${api.basePath}/bans`, encryptedRoute(decryptor, { replay }));
  app.use(api.basePath, api.router);
  return api;
}
