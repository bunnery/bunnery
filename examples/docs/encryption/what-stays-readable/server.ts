import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor));

app.post("/api/cards", (req, res) => {
  const { card } = req.body as { card: string };
  // The cookie came as the proxy left it.
  const cookies = req.cookies as { session?: string };
  const { session } = cookies;
  res.json({ saved: card.slice(-4), session });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
