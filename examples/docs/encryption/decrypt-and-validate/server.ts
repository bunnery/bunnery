import { BunHttpAdapter, validate } from "@bunnery/common";
import { createDecryptor, encrypted } from "@bunnery/encryption/server";
import { z } from "zod";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// The schema describes the form as it is once opened.
const Order = z.object({
  name: z.string().min(1),
  card: z.string().regex(/^\d{12,19}$/),
  address: z.object({
    street: z.string().min(3),
    city: z.string().min(1),
  }),
});

// Each encrypted field, and the purpose it was sealed for.
const fields = {
  card: "card",
  "address.street": "street",
};
const Sealed = encrypted(decryptor, Order, { fields });

const app = new BunHttpAdapter();
// Answer a refused form at once, with its issues.
const respond = { onFailure: "respond" } as const;
const checked = validate({ body: Sealed }, respond);
app.post("/orders", checked, (req, res) => {
  const { name, card, address } = req.body;
  const { street } = address;
  const last4 = card.slice(-4);
  const saved = `${name}, card ${last4}, ${street}`;
  res.status(201).json({ saved });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
