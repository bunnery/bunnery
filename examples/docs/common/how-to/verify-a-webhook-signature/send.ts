import { createHmac } from "node:crypto";
import process from "node:process";

// What the payment service does on its side.
const secret = process.env.WEBHOOK_SECRET ?? "replace-me";
const url = "http://127.0.0.1:3000/webhooks/payments";

function sign(body: string, time: number, key = secret) {
  const mac = createHmac("sha256", key).update(`${time}.${body}`);
  return `sha256=${mac.digest("hex")}`;
}

async function post(body: string, time: number, signature: string) {
  const answer = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Time": String(time),
      "X-Webhook-Signature": signature,
    },
    body,
  });
  return answer.status;
}

const now = Math.floor(Date.now() / 1000);
const body = JSON.stringify({ type: "payment.paid", amount: 2500 });
const changed = body.replace("2500", "9900");
const old = now - 3600;

console.log("genuine:", await post(body, now, sign(body, now)));
console.log("body changed:", await post(changed, now, sign(body, now)));
console.log("wrong secret:", await post(body, now, sign(body, now, "x")));
console.log("an hour old:", await post(body, old, sign(body, old)));
