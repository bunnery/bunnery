import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter, validate } from "@bunnery/common";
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

// Whose payments these are. In your app: the user's id.
const scope = () => "ada";
const once = idempotency(cache, {
  scope,
  required: true,
  // Headers are not sealed, so take the key from the body,
  // and never from a header someone on the way could change.
  key: (req) => {
    const found = Key.safeParse(req.body);
    return found.success ? found.data.paymentId : undefined;
  },
});

let charges = 0;
const body = validate({ body: Payment });
app.post("/api/payments", once, body, (req, res) => {
  charges += 1;
  const { amount } = req.body;
  console.log(`Charged ${amount}, charge ${charges}`);
  res.status(201).json({ charge: charges, amount });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
