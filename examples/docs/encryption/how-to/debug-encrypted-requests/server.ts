import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// Plain requests are refused in production only.
const production = Bun.env.NODE_ENV === "production";

const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor, { required: production }));

app.post("/api/answers", (req, res) => {
  res.status(201).json({ saved: req.body });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
