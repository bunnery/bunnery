import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { auth } from "./auth";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const replay = { store: memoryReplayStore() };

const app = new BunHttpAdapter();

// better-auth's routes take encrypted requests only.
mountAuth(app, auth, {
  before: [encryptedRoute(decryptor, { replay })],
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
