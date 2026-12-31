import { signRequest } from "@bunnery/signatures";
import { Buffer } from "node:buffer";

const encoded = Bun.env.SIGNING_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");

const url = "http://localhost:3000/payments";
const payment = new Request(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ amount: 120 }),
});
const signed = await signRequest(payment, {
  alg: "hmac-sha256",
  key: secret,
  keyId: "billing",
});

// Send the signed request to one server.
async function send(label: string, port: number) {
  const target = `http://localhost:${port}/payments`;
  const response = await fetch(target, {
    method: "POST",
    headers: signed.headers,
    body: await signed.clone().arrayBuffer(),
  });
  const { status } = response;
  console.log(label, status, await response.json());
}

await send("Payment:", 3000);
// A copy, sent again to each server.
await send("Copy to the same server:", 3000);
await send("Copy to the other server:", 4000);
