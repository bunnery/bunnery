import { BunHttpAdapter, validate } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

const Answer = z.object({ allergies: z.string() });

const app = new BunHttpAdapter();

// Every route under /api takes encrypted requests only.
const replay = { store: memoryReplayStore() };
app.use("/api", encryptedRoute(decryptor, { replay }));

// From here on, an ordinary route.
app.post("/api/answers", validate({ body: Answer }), (req, res) => {
  res.status(201).json({ saved: req.body.allergies });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
