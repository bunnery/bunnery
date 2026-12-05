import { createHmac } from "node:crypto";

// What the sending service does: sign the body, then post it.
const secret = Bun.env.WEBHOOK_SECRET ?? "replace-me-with-a-random-secret";
const url = "http://localhost:3000/webhooks/payments";
const body = JSON.stringify({ event: "paid", amount: 1200 });
const hmac = createHmac("sha256", secret).update(body);
const signature = hmac.digest("hex");

async function post(text: string) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature": signature,
    },
    body: text,
  });
  return `${response.status} ${await response.text()}`;
}

console.log(`Signed: ${await post(body)}`);
// The same signature on a changed body.
const changed = body.replace("1200", "9999");
console.log(`Changed: ${await post(changed)}`);
