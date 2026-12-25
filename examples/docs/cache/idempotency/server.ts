import { BunHttpAdapter } from "@bunnery/common";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";

const cache = createCache({
  driver: sqliteDriver({ path: "idempotency.sqlite" }),
  namespace: "idempotency",
});
const once = idempotency(cache, {
  // Whose keys these are. In your app: the signed-in user's id.
  scope: (req) => req.headersObj.get("x-user") ?? undefined,
});

let payments = 0;
const app = new BunHttpAdapter();

app.post("/payments", once, async (req, res) => {
  payments++;
  console.log(`Charging payment ${payments}...`);
  await Bun.sleep(300); // the payment provider
  const { amount } = req.body as { amount: number };
  res.status(201).json({ id: payments, amount });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
