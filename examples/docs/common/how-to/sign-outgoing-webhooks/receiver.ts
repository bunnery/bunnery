import { env } from "node:process";
import type { RouterHandler } from "@bunnery/common";
import { BunHttpAdapter, validate } from "@bunnery/common";
import {
  createRemoteNonceCache,
  verifyEnvelope,
} from "@bunnery/common/envelope";
import { z } from "zod";

// The current secret signs; the previous one is still
// accepted until every sender has moved to the new one.
const current = env.WEBHOOK_SECRET ?? "demo-secret-2";
const previous = env.WEBHOOK_PREVIOUS_SECRET;
const secret = previous ? [current, previous] : current;

// Remembers each signature for its five minutes.
const nonces = createRemoteNonceCache();
const how = { direction: "request", secret, nonces } as const;

const genuine: RouterHandler = async (req, res, next) => {
  const header = req.get("x-webhook-signature");
  const body = req.buffer ?? null;
  const result = await verifyEnvelope(body, header, how);
  if (!result.ok) {
    const { code, detail, status } = result;
    return res.status(status).json({ code, error: detail });
  }
  // Once no sender uses the previous secret, remove it.
  if (result.keyIndex > 0) {
    console.log("signed with the old secret");
  }
  next();
};

const OrderPaid = z.object({
  type: z.literal("order.paid"),
  id: z.string(),
  amount: z.number(),
});

// retainBuffer keeps each body's exact bytes on req.buffer.
const request = { retainBuffer: true };
export const app = new BunHttpAdapter(0, { request });

const checkBody = validate({ body: OrderPaid });
app.post("/webhooks", genuine, checkBody, (req, res) => {
  const { type, id, amount } = req.body;
  console.log(`${type} ${id}: ${amount}`);
  res.sendStatus(204);
});

if (import.meta.main) {
  await app.listen(4000);
  console.log(`Listening on ${app.url}`);
}
