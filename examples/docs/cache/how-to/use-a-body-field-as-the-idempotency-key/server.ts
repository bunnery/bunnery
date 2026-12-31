import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";
import { z } from "zod";

// What the shop's checkout already sends.
const Payment = z.object({ paymentId: z.string(), amount: z.number() });
// What a refusal says, for a client to act on.
const Problem = z.object({ code: z.string() });

// The kept answers. Several servers share one store.
const cache = createCache({
  driver: sqliteDriver({ path: "idempotency.sqlite" }),
  namespace: "idempotency",
});
const once = idempotency(cache, {
  // Whose keys these are. A real app uses the signed-in user.
  scope: (req) => req.get("x-account") ?? undefined,
  // The key is the payment's own id, from the body.
  key: (req) => Payment.safeParse(req.body).data?.paymentId,
  // A payment without one is refused, not run.
  required: true,
});

let charges = 0;
const app = new BunHttpAdapter();
app.post("/payments", once, (req, res) => {
  const { amount } = Payment.parse(req.body);
  charges += 1;
  res.status(201).json({ charge: charges, amount });
});

async function pay(label: string, body: object) {
  const answer = await app.fetch("/payments", {
    method: "POST",
    headers: { "content-type": "application/json", "x-account": "acct-1" },
    body: JSON.stringify(body),
  });
  const replayed = answer.headers.get("Idempotent-Replayed") ?? "no";
  const said = answer.ok
    ? await answer.text()
    : Problem.parse(await answer.json()).code;
  console.log(`${label}: ${answer.status} ${said}, replayed ${replayed}`);
}

await pay("First try", { paymentId: "pay_1001", amount: 4200 });
await pay("Retry", { paymentId: "pay_1001", amount: 4200 });
await pay("Another payment", { paymentId: "pay_1002", amount: 990 });
await pay("No payment id", { amount: 990 });
console.log(`Cards charged: ${charges}`);
