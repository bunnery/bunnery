import { BunHttpAdapter, validate } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import type { Decryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const Card = z.object({ card: z.string() });

// The app takes its decryptor, so a test can give it one.
export function createApp(decryptor: Decryptor) {
  const app = new BunHttpAdapter();
  const replay = { store: memoryReplayStore() };
  app.use("/api", encryptedRoute(decryptor, { replay }));

  const body = validate({ body: Card });
  app.post("/api/cards", body, (req, res) => {
    const { card } = req.body;
    res.status(201).json({ last4: card.slice(-4) });
  });
  return app;
}
