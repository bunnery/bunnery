import { signRequest } from "@bunnery/signatures";
import { z } from "zod";

const PublicJwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
});
const PrivateJwk = PublicJwk.extend({ d: z.string() });

// Plays the sender, with its private key.
const saved = Bun.env.SENDER_PRIVATE_KEY ?? "{}";
const jwk = PrivateJwk.parse(JSON.parse(saved));
const key = await crypto.subtle.importKey(
  "jwk",
  jwk,
  { name: "Ed25519" },
  false,
  ["sign"],
);

const url = "http://localhost:4000/webhooks/payments";
const event = { type: "payment.settled", amount: 1250 };

const webhook = <Body>(body: Body) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const keyId = "payments-1";
const sign = { alg: "ed25519", key, keyId } as const;

// Sends a signed request as it is: URL, headers and body.
async function deliver(label: string, request: Request) {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: await request.clone().arrayBuffer(),
  });
  const { status } = response;
  console.log(label, status, await response.json());
}

const signed = await signRequest(webhook(event), sign);
await deliver("Signed:", signed);
await deliver("Sent again:", signed);

// The same signature, with the amount changed on the way.
const changed = { ...event, amount: 999_999 };
const body = JSON.stringify(changed);
await deliver("Changed:", new Request(signed, { body }));

// No signature at all.
await deliver("Unsigned:", webhook(event));
