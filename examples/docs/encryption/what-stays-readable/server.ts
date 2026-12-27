import { BunHttpAdapter, validate } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const body = z.object({ card: z.string() });
const cookies = z.object({ session: z.string().optional() });
const checked = validate({ body, cookies });

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor));

app.post("/api/cards", checked, (req, res) => {
  const { card } = req.body;
  // The cookie came as the proxy left it.
  const { session } = req.cookies;
  res.json({ saved: card.slice(-4), session });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
