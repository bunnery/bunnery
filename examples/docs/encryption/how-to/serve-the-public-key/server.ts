import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, publicKeys } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

const app = new BunHttpAdapter();

// Answers { publicKeys: ["bxp1.…"] }, never from a cache.
app.get("/encryption-keys", publicKeys(decryptor));

app.post("/notes", encryptedRoute(decryptor), (req, res) => {
  res.json(req.body);
});

const port = Number(Bun.argv[2] ?? 3000);
await app.listen(port);
console.log(`Listening on http://localhost:${port}`);
