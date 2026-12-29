import type { BunRequest, BunResponse } from "@bunnery/common";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";

// The kept answers. Several servers share one store.
const cache = createCache({
  driver: sqliteDriver({ path: "idempotency.sqlite" }),
  namespace: "idempotency",
});
const once = idempotency(cache, {
  // Whose keys these are. A real app uses the signed-in user.
  scope: (req) => req.get("x-account") ?? undefined,
});

let charges = 0;
const app = new BunHttpAdapter();
app.post("/payments", once, (_req: BunRequest, res: BunResponse) => {
  charges += 1;
  console.log(`Charged the card (charge ${charges})`);
  res.status(201).json({ payment: charges });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
