import { BunHttpAdapter, validate } from "@bunnery/common";
import { createDecryptor, encrypted } from "@bunnery/encryption/server";
import { z } from "zod";

// The private key stays on the server.
const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// What the data looks like once it is decrypted.
const Profile = z.object({
  name: z.string(),
  card: z.string().min(12),
});

// The card arrives encrypted, for the purpose "card".
const EncryptedProfile = encrypted(decryptor, Profile, {
  fields: { card: "card" },
});
const checkProfile = validate({ body: EncryptedProfile });

const app = new BunHttpAdapter();

app.post("/profile", checkProfile, (req, res) => {
  const { name, card } = req.body;
  res.json({ name, cardEndsIn: card.slice(-4) });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
