import { signRequest } from "@bunnery/signatures";
import { z } from "zod";

const origin = "http://localhost:3000";
const clientId = "example-orders";

// The partner's key and secret, from .env.
const Jwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
  d: z.string(),
});
const text = Bun.env.PARTNER_SIGNING_KEY ?? "{}";
const saved = Jwk.parse(JSON.parse(text));
const ed25519 = { name: "Ed25519" };
const sign = ["sign"] as const;
const { subtle } = crypto;
const key = await subtle.importKey("jwk", saved, ed25519, false, sign);
const secret = Bun.env.PARTNER_CLIENT_SECRET ?? "";

// 1. Get a token with the client secret.
const form = new URLSearchParams({
  grant_type: "client_credentials",
  client_id: clientId,
  client_secret: secret,
});
const tokenUrl = `${origin}/oauth/token`;
const answer = await fetch(tokenUrl, { method: "POST", body: form });
const Token = z.object({ access_token: z.string() });
const { access_token: token } = Token.parse(await answer.json());
console.log(`Token: ${answer.status}`);

// 2. Sign each call with the private key.
const auth = { Authorization: `Bearer ${token}` };
const signing = { alg: "ed25519", key, keyId: "orders-1" } as const;
async function signed(
  path: string,
  init: RequestInit = {},
  components: string[] = [],
) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", auth.Authorization);
  const request = new Request(origin + path, { ...init, headers });
  return signRequest(request, { ...signing, components });
}

// Sends what was signed, with this body.
const Problem = z.object({ code: z.string() });
async function send(label: string, request: Request, body?: string) {
  const { url, method, headers } = request;
  const response = await fetch(url, { method, headers, body });
  const text = await response.text();
  const problem = Problem.safeParse(JSON.parse(text));
  const said = problem.success ? problem.data.code : text;
  console.log(`${label}: ${response.status} ${said}`);
}

const list = await signed("/partner/orders");
await send("Signed GET", list);

const order = JSON.stringify({ sku: "tea-1", quantity: 3 });
const json = { "Content-Type": "application/json" };
const post = { method: "POST", headers: json, body: order };
const create = await signed("/partner/orders", post);
await send("Signed POST", create, order);

const changed = JSON.stringify({ sku: "tea-1", quantity: 300 });
await send("Body changed on the way", create, changed);
await send("The same POST again", create, order);

const plain = new Request(`${origin}/partner/orders`, {
  headers: auth,
});
await send("Not signed", plain);

// Payments ask for Idempotency-Key in the signature.
const payment = (id: string) => ({
  method: "POST",
  headers: { ...json, "Idempotency-Key": id },
  body: "{}",
});
const short = await signed("/partner/payments", payment("pay-1"));
await send("Payment, key not signed", short, "{}");
const covered = await signed("/partner/payments", payment("pay-2"), [
  "idempotency-key",
]);
await send("Payment, key signed", covered, "{}");
