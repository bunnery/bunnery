import {
  createClientAssertion,
  createDpopProof,
  signRequest,
} from "@bunnery/signatures";
import { z } from "zod";

const origin = "http://localhost:3000";
const tokenUrl = `${origin}/oauth/token`;
const ordersUrl = `${origin}/partner/orders`;
const clientId = "example-orders";

// The private keys keys.ts kept in .env.
const Jwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
  d: z.string(),
});
const { subtle } = crypto;
const ed25519 = { name: "Ed25519" };
async function privateKey(saved = "{}") {
  const jwk = Jwk.parse(JSON.parse(saved));
  const uses = ["sign"] as const;
  return subtle.importKey("jwk", jwk, ed25519, false, uses);
}
const { PARTNER_LOGIN_KEY, PARTNER_SIGNING_KEY } = Bun.env;
const loginKey = await privateKey(PARTNER_LOGIN_KEY);
const signingKey = await privateKey(PARTNER_SIGNING_KEY);

// A DPoP key, made for this session. The token is bound
// to it.
const p256 = { name: "ECDSA", namedCurve: "P-256" };
const both = ["sign", "verify"] as const;
const dpopKey = await subtle.generateKey(p256, false, both);

// 1. Sign in with a client assertion, and get a token.
const urn = "urn:ietf:params:oauth:client-assertion-type";
const assertion = await createClientAssertion({
  key: loginKey,
  clientId,
  audience: tokenUrl,
  keyId: "login-1",
});
const form = new URLSearchParams({
  grant_type: "client_credentials",
  client_id: clientId,
  client_assertion_type: `${urn}:jwt-bearer`,
  client_assertion: assertion,
});
const proof = await createDpopProof({
  key: dpopKey,
  method: "POST",
  url: tokenUrl,
});
// The partner's address, as your proxy passes it on.
const partnerIp = "203.0.113.9";
const tokenAnswer = await fetch(tokenUrl, {
  method: "POST",
  headers: { DPoP: proof, "X-Forwarded-For": partnerIp },
  body: form,
});
const Token = z.object({
  access_token: z.string(),
  token_type: z.string(),
});
const token = Token.parse(await tokenAnswer.json());
const issued = `${tokenAnswer.status} ${token.token_type}`;
console.log(`Token: ${issued}`);

// 2. A call: bound to the DPoP key, then signed.
async function orders(from: string, sign = true) {
  const accessToken = token.access_token;
  const dpop = await createDpopProof({
    key: dpopKey,
    method: "GET",
    url: ordersUrl,
    accessToken,
  });
  const request = new Request(ordersUrl, {
    headers: {
      Authorization: `DPoP ${accessToken}`,
      DPoP: dpop,
      "X-Forwarded-For": from,
    },
  });
  if (!sign) return request;
  const keyId = "signing-1";
  const alg = "ed25519";
  const key = signingKey;
  return signRequest(request, { alg, key, keyId });
}

async function show(label: string, request: Request) {
  const response = await fetch(request);
  console.log(`${label}: ${response.status}`);
  console.log(`  ${await response.text()}`);
}

const call = await orders(partnerIp);
// A GET has no body, so one request can be sent twice.
await show("Signed call", call);
await show("The same call again", call);
await show("Not signed", await orders(partnerIp, false));
await show("From elsewhere", await orders("198.51.100.7"));

// Someone who copied the token, but has no DPoP key.
const copied = new Request(ordersUrl, {
  headers: {
    Authorization: `Bearer ${token.access_token}`,
    "X-Forwarded-For": partnerIp,
  },
});
await show("A copied token alone", copied);
