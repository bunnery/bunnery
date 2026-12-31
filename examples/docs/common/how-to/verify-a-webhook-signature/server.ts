import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";

// The secret the payment service gave you, read once at start.
const secret = process.env.WEBHOOK_SECRET ?? "replace-me";
const fiveMinutes = 5 * 60;

function isGenuine(body: Buffer, time: string, signature: string) {
  const age = Math.abs(Date.now() / 1000 - Number(time));
  if (!Number.isFinite(age) || age > fiveMinutes) return false;

  const expected = createHmac("sha256", secret)
    .update(`${time}.`)
    .update(body)
    .digest();
  const given = Buffer.from(signature.replace(/^sha256=/, ""), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// retainBuffer keeps each body's exact bytes on req.buffer.
const app = new BunHttpAdapter(0, { request: { retainBuffer: true } });

app.post("/webhooks/payments", (req, res) => {
  const time = req.get("x-webhook-time") ?? "";
  const signature = req.get("x-webhook-signature") ?? "";
  if (!req.buffer || !isGenuine(req.buffer, time, signature)) {
    return res.status(401).json({ error: "bad signature" });
  }
  // Only now trust the parsed body.
  const event = req.body as { type: string; amount: number };
  console.log(`Paid: ${event.type} ${event.amount}`);
  res.sendStatus(204);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
