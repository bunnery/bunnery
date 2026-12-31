import { env } from "node:process";
import { signEnvelope } from "@bunnery/common/envelope";

export interface OrderPaid {
  type: "order.paid";
  id: string;
  amount: number;
}

// Sign the exact bytes you send, and send them unchanged.
export async function signed(
  event: OrderPaid,
  secret: string,
  now = Date.now(),
) {
  const body = JSON.stringify(event);
  const how = { direction: "request", secret, now } as const;
  const signature = await signEnvelope(body, how);
  const headers = {
    "content-type": "application/json",
    "x-webhook-signature": signature,
  };
  return { method: "POST", headers, body };
}

if (import.meta.main) {
  const secret = env.WEBHOOK_SECRET ?? "demo-secret-2";
  const type = "order.paid";
  const event = { type, id: "ord_1", amount: 42 } as const;
  const url = "http://localhost:4000/webhooks";
  const answer = await fetch(url, await signed(event, secret));
  console.log(answer.status, await answer.text());
}
