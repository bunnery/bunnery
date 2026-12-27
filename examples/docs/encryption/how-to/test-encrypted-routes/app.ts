import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import type { Decryptor } from "@bunnery/encryption/server";

// The app takes its decryptor, so a test can give it one.
export function createApp(decryptor: Decryptor) {
  const app = new BunHttpAdapter();
  const replay = { store: memoryReplayStore() };
  app.use("/api", encryptedRoute(decryptor, { replay }));

  app.post("/api/cards", (req, res) => {
    const { card } = req.body as { card: string };
    res.status(201).json({ last4: card.slice(-4) });
  });
  return app;
}
