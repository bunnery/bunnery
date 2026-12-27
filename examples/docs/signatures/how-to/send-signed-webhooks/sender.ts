import { BunHttpAdapter } from "@bunnery/common";
import { signRequest } from "@bunnery/signatures";
import { z } from "zod";

const PublicJwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
});
const PrivateJwk = PublicJwk.extend({ d: z.string() });

// The private key, from .env. It never leaves this app.
const saved = Bun.env.WEBHOOK_SIGNING_KEY ?? "{}";
const jwk = PrivateJwk.parse(JSON.parse(saved));
const keyId = "webhooks-2027";
const uses = ["sign"] as const;
const key = await crypto.subtle.importKey(
  "jwk",
  jwk,
  { name: "Ed25519" },
  false,
  uses,
);

// The public half: only the members a public key has.
const { kty, crv, x } = jwk;
const published = { keys: [{ kty, crv, x, kid: keyId }] };

// Where your customer asked to receive events.
const endpoint = "http://localhost:4000/hooks";
const options = { alg: "ed25519", key, keyId } as const;

async function deliver(event: object) {
  const request = new Request(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  // Sign last, then send exactly what was signed.
  const signed = await signRequest(request, options);
  const response = await fetch(signed);
  return response.status;
}

const app = new BunHttpAdapter();

app.get("/webhook-keys", (_req, res) => {
  res.json(published);
});

let orders = 0;
app.post("/orders", async (_req, res) => {
  orders += 1;
  const event = { type: "order.created", order: orders };
  const delivered = await deliver(event);
  res.json({ order: orders, delivered });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
