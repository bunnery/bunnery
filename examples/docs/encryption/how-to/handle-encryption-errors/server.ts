import { BunHttpAdapter, validate } from "@bunnery/common";
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const app = new BunHttpAdapter();

// Outside /api: plain answers, as a proxy's could be.
app.get("/maintenance", (_req, res) => {
  res.status(503).json({ error: "back in five minutes" });
});
app.get("/hello", (_req, res) => {
  res.json({ hello: "world" });
});

app.use("/api", encryptedRoute(decryptor));

const quantity = z.number().int().min(1);
const Order = z.object({ quantity });
const respond = { onFailure: "respond" } as const;
const checked = validate({ body: Order }, respond);
app.post("/api/orders", checked, (req, res) => {
  res.status(201).json({ ordered: req.body.quantity });
});
app.post("/api/refunds", () => {
  throw new Error("the payment service did not answer");
});

// Its answer is sealed too, as every answer under /api is.
app.use(((_error, _req, res, _next) => {
  res.status(500).json({ error: "try again in a minute" });
}) satisfies RouterErrorMiddlewareHandler);

await app.listen(3000);
console.log("Listening on http://localhost:3000");
