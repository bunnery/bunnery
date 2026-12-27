import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter, validate } from "@bunnery/common";
import type { RouterHandler } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const Payment = z.object({ amount: z.number() });
const Key = z.object({ paymentId: z.string() });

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
  const key = Key.safeParse(req.body);
  req.headersObj.delete("idempotency-key");
  if (key.success) {
    req.headersObj.set("idempotency-key", key.data.paymentId);
  }
  next();
};
// Whose payments these are. In your app: the user's id.
const scope = () => "ada";
const once = idempotency(cache, { scope, required: true });

let charges = 0;
app.use("/api/payments", keyFromBody);
const body = validate({ body: Payment });
app.post("/api/payments", once, body, (req, res) => {
  charges += 1;
  const { amount } = req.body;
  console.log(`Charged ${amount}, charge ${charges}`);
  res.status(201).json({ charge: charges, amount });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
