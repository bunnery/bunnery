import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const Payment = z.object({
  id: z.number(),
  amount: z.number(),
});
const checkPayment = validate(
  { body: z.object({ amount: z.number().positive() }) },
  { responses: { 201: Payment } },
);

// Keeps each key's first answer for 24 hours. With
// several servers, use a driver they share, such as Redis.
const cache = createCache({
  driver: sqliteDriver({ path: "idempotency.sqlite" }),
  namespace: "idempotency",
});
const once = idempotency(cache, {
  // Whose keys these are: in an app, the signed-in
  // user's id. Here, a header.
  scope: (req) => req.get("x-user") ?? undefined,
  required: true,
});

let charges = 0;
export const app = new BunHttpAdapter();

app.post("/payments", once, checkPayment, (req, res) => {
  charges++;
  console.log(`Charging card, charge ${charges}`);
  res.status(201).json({ id: charges, amount: req.body.amount });
});
