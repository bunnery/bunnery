import { createCache, sqliteDriver } from "@bunnery/cache";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, replayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// Every server keeps the ids it has seen in one file.
const driver = sqliteDriver({ path: "replay.sqlite" });
const store = replayStore(createCache({ driver }));

const app = new BunHttpAdapter();
const replay = { store };
app.use("/api", encryptedRoute(decryptor, { replay }));

// How many payments this server has made.
let payments = 0;
app.post("/api/payments", (_req, res) => {
  payments += 1;
  res.json({ payments });
});

const port = Number(Bun.argv[2] ?? 3000);
await app.listen(port);
console.log(`Listening on http://localhost:${port}`);
