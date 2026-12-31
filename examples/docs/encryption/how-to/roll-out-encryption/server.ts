import type { RouterHandler } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// --required, once the older pages are gone.
const required = Bun.argv.includes("--required");
const replay = { store: memoryReplayStore() };

// Counts each kind of request, as it arrives.
const arrived = { plain: 0, encrypted: 0 };
const type = "application/vnd.bunnery.encrypted";
const count: RouterHandler = (req, _res, next) => {
  const { headers } = req.request;
  const inHeader = headers.has("x-bunnery-encryption");
  const inBody = headers.get("content-type") === type;
  const kind = inHeader || inBody ? "encrypted" : "plain";
  arrived[kind] += 1;
  next();
};

const app = new BunHttpAdapter();
const all = encryptedRoute(decryptor, { required, replay });
app.use("/api", count, all);

app.post("/api/notes", (req, res) => {
  res.json(req.body);
});

// A payment is never taken in plain text, even now.
const always = encryptedRoute(decryptor);
app.post("/api/payments", always, (_req, res) => {
  res.json({ paid: true });
});

app.get("/arrived", (_req, res) => {
  res.json(arrived);
});

const port = Number(Bun.argv[2] ?? 3000);
await app.listen(port);
console.log(`Listening on http://localhost:${port}`);
