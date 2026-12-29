// The sender's side: sign each call with its private key.
import { signRequest } from "@bunnery/signatures";
import { z } from "zod";

const PUBLIC = "https://hooks.example.com"; // the address the sender signs
const APP = "http://localhost:3000"; // where this demo actually sends it

const PrivateJwk = z.object({
  kty: z.string(),
  crv: z.string(),
  x: z.string(),
  d: z.string(),
});
const jwk = PrivateJwk.parse(await Bun.file("sender-key.json").json());
const key = await crypto.subtle.importKey(
  "jwk",
  jwk,
  { name: "Ed25519" },
  false,
  ["sign"],
);

/** A payment event, signed for the public address. */
function event(amount: number): Promise<Request> {
  const request = new Request(`${PUBLIC}/webhooks/payments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event: "payment.settled", amount }),
  });
  return signRequest(request, { alg: "ed25519", key, keyId: "sender-1" });
}

/** Sends a request to the app, as a proxy in front of it would, with this body. */
async function deliver(label: string, request: Request, body: string) {
  const answer = await fetch(APP + new URL(request.url).pathname, {
    method: request.method,
    headers: request.headers,
    body,
  });
  console.log(`${label}: ${answer.status} ${await answer.text()}`);
}

const signed = await event(1200);
const body = await signed.clone().text();
await deliver("signed", signed, body);
await deliver("the same again", signed, body);
await deliver(
  "body changed on the way",
  await event(1200),
  body.replace("1200", "9900"),
);
await deliver(
  "unsigned",
  new Request(`${PUBLIC}/webhooks/payments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  }),
  body,
);
