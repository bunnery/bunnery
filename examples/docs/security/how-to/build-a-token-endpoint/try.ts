import { createClientAssertion, createDpopProof } from "@bunnery/signatures";
import { Buffer } from "node:buffer";
import { z } from "zod";

const tokenUrl = "http://localhost:3000/oauth/token";
const grant = { grant_type: "client_credentials" };

const Answer = z.union([
  z.object({
    token_type: z.string(),
    cnf: z.record(z.string(), z.string()).optional(),
  }),
  z.object({ error: z.string(), error_description: z.string() }),
]);
function describe(answer: z.infer<typeof Answer>) {
  if ("error" in answer) return `${answer.error}: ${answer.error_description}`;
  const bound = Object.keys(answer.cnf ?? {}).join();
  return `${answer.token_type}, bound to ${bound || "nothing"}`;
}
async function ask(label: string, init: RequestInit) {
  const res = await fetch(tokenUrl, { method: "POST", ...init });
  const answer = Answer.parse(await res.json());
  console.log(`${label}: ${res.status} ${describe(answer)}`);
  return res;
}

// 1. example-reports, with its secret in Basic auth.
const secret = Bun.env.REPORTS_SECRET ?? "";
function basic(id: string, password: string) {
  const pair = Buffer.from(`${id}:${password}`);
  return `Basic ${pair.toString("base64")}`;
}
const good = basic("example-reports", secret);
const res = await ask("Secret", {
  headers: { Authorization: good },
  body: new URLSearchParams(grant),
});
console.log(`  Cache-Control: ${res.headers.get("cache-control")}`);

const wrong = basic("example-reports", "not-the-secret");
await ask("Wrong secret", {
  headers: { Authorization: wrong },
  body: new URLSearchParams(grant),
});

// Two methods at once are refused, even if both are right.
await ask("Two methods", {
  headers: { Authorization: good },
  body: new URLSearchParams({ ...grant, client_secret: secret }),
});

// 2. example-mobile, with a client assertion signed by its
// key, and a DPoP proof for the token's key.
const Jwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
  d: z.string(),
});
const { subtle } = crypto;
const jwk = Jwk.parse(JSON.parse(Bun.env.MOBILE_KEY ?? "{}"));
const ed25519 = { name: "Ed25519" };
const key = await subtle.importKey("jwk", jwk, ed25519, false, ["sign"]);
const assertion = await createClientAssertion({
  key,
  clientId: "example-mobile",
  audience: tokenUrl,
  keyId: "mobile-1",
});
const urn = "urn:ietf:params:oauth:client-assertion-type";
const form = new URLSearchParams({
  ...grant,
  client_id: "example-mobile",
  client_assertion_type: `${urn}:jwt-bearer`,
  client_assertion: assertion,
});

const p256 = { name: "ECDSA", namedCurve: "P-256" };
const dpopKey = await subtle.generateKey(p256, false, ["sign", "verify"]);
async function dpop() {
  const proof = { key: dpopKey, method: "POST", url: tokenUrl };
  return createDpopProof(proof);
}
await ask("Key", { headers: { DPoP: await dpop() }, body: form });
await ask("Same assertion", {
  headers: { DPoP: await dpop() },
  body: form,
});

// A secret is refused for a client that signs in by key.
const mobile = basic("example-mobile", secret);
await ask("Mobile, a secret", {
  headers: { Authorization: mobile },
  body: new URLSearchParams(grant),
});
