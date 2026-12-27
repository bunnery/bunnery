import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";
import type { RouterHandler } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const driver = sqliteDriver({ path: "payments.sqlite" });
const namespace = "payments";
const cache = createCache({ driver, namespace });

const app = new BunHttpAdapter();
app.use("/api", encryptedRoute(decryptor));

// Headers are not sealed, so take the key from the body,
// and never from a header someone on the way could change.
const keyFromBody: RouterHandler = (req, _res, next) => {
  const body = req.body as { paymentId?: unknown };
  const { paymentId } = body;
  req.headersObj.delete("idempotency-key");
  if (typeof paymentId === "string") {
    req.headersObj.set("idempotency-key", paymentId);
  }
  next();
};
// Whose payments these are. In your app: the user's id.
const scope = () => "ada";
const once = idempotency(cache, { scope, required: true });

let charges = 0;
app.use("/api/payments", keyFromBody);
app.post("/api/payments", once, (req, res) => {
  charges += 1;
  const { amount } = req.body as { amount: number };
  console.log(`Charged ${amount}, charge ${charges}`);
  res.status(201).json({ charge: charges, amount });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
