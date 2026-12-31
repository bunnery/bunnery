import type { BunHttpAdapter } from "@bunnery/common";
import { validate } from "@bunnery/common";
import {
  encryptedRoute,
  memoryReplayStore,
  publicKeys,
} from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";
import { env } from "./env";
import { Invalid } from "./schemas";

/** What `POST /secure/echo` takes, and answers. */
const Message = z.object({ text: z.string().min(1).max(1000) });

/**
 * Puts end-to-end encryption on the app: `GET /encryption-keys` answers the
 * public key a client encrypts with, and `POST /secure/echo` takes only
 * encrypted requests, opened with the private keys `ENCRYPTION_PRIVATE_KEYS`
 * holds, and answers encrypted. Anyone between the client and the app (a
 * proxy, a request log) sees ciphertext.
 */
export function installEncryption(app: BunHttpAdapter): void {
  const decryptor = createDecryptor({ keys: env.ENCRYPTION_PRIVATE_KEYS });

  app.get(
    "/encryption-keys",
    validate(
      {},
      { responses: { 200: z.object({ publicKeys: z.array(z.string()) }) } },
    ),
    publicKeys(decryptor),
  );

  app.post(
    "/secure/echo",
    // A plain request is refused with 415, and a copy of one already
    // received with 409. The ids it remembers are this process's: with
    // several, give it a shared store (`replayStore(cache)`).
    encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
    validate(
      { body: Message },
      { onFailure: "respond", responses: { 200: Message, 400: Invalid } },
    ),
    (req, res) => {
      // The body arrives opened; the answer is encrypted on the way out.
      res.json({ text: req.body.text });
    },
  );
}
