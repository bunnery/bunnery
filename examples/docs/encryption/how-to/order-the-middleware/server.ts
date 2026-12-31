import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";
import {
  BunHttpAdapter,
  compression,
  cors,
  throttle,
  validate,
} from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const cache = createCache({ driver: memoryDriver() });
const app = new BunHttpAdapter();

// 1. Before it: answers a browser's preflight, which
//    is never encrypted.
app.use(cors({ origin: "https://shop.example.com" }));
// 2. Before it: refuses early, before any work.
const limit = throttle({ limit: 2, window: "1m" });
app.use("/api/orders", limit);
// 3. Anywhere: it leaves encrypted replies alone.
app.use(compression());
// 4. Opens each request, and seals each reply.
app.use("/api", encryptedRoute(decryptor));
// 5. After it: keeps the plain reply on the server.
const cached = cacheResponse(cache, { ttl: 60_000 });
app.use("/api/prices", cached);

let runs = 0;
app.get("/api/prices", (_req, res) => {
  runs += 1;
  res.json({ tea: 3, run: runs });
});

// 6. After it: validation reads the opened body.
const Order = z.object({ sku: z.string() });
const checked = validate({ body: Order });
app.post("/api/orders", checked, (req, res) => {
  res.status(201).json({ ordered: req.body.sku });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
