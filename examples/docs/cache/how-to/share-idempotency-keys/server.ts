import type { BunRequest, BunResponse } from "@bunnery/common";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";

// Every server opens the same store. Here, one SQLite file.
const cache = createCache({
  driver: sqliteDriver({ path: "idempotency.sqlite" }),
  namespace: "idempotency",
});

const once = idempotency(cache, {
  // Whose keys these are. A real app uses the signed-in user's id.
  scope: (req) => req.get("x-account") ?? undefined,
  required: true, // a payment without a key is refused
});

const app = new BunHttpAdapter();
const port = Number(Bun.env.PORT ?? 3000);

app.post("/payments", once, async (_req: BunRequest, res: BunResponse) => {
  await Bun.sleep(1_000); // the bank takes a second
  console.log("Charged the card");
  res.status(201).json({ paid: true, by: `the server on ${port}` });
});

await app.listen(port);
console.log(`Listening on http://localhost:${port}/`);
