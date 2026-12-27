import { createDpopProof } from "@bunnery/signatures";
import { z } from "zod";

const origin = "http://localhost:3000";
const tokenUrl = `${origin}/token`;
const ordersUrl = `${origin}/orders`;

// A key pair the client cannot export, only use.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
async function newKey() {
  const pair = await subtle.generateKey(algorithm, false, ["sign", "verify"]);
  // Ed25519 makes a pair: this check tells TypeScript so.
  if ("privateKey" in pair) return pair;
  throw new TypeError("no pair");
}
const key = await newKey();

// 1. Ask for a token, with a proof and no token yet.
const proof = await createDpopProof({
  key,
  method: "POST",
  url: tokenUrl,
});
const issued = await fetch(tokenUrl, {
  method: "POST",
  headers: { dpop: proof },
});
const Issued = z.object({ token: z.string(), type: z.string() });
const { token, type } = Issued.parse(await issued.json());
console.log("Token:", issued.status, type);

// 2. Call the API: the token, and a proof for this call.
async function listOrders(label: string, proof?: string) {
  const headers: Record<string, string> = {
    authorization: `DPoP ${token}`,
  };
  if (proof) headers.dpop = proof;
  const response = await fetch(ordersUrl, { headers });
  const { status } = response;
  console.log(label, status, await response.json());
}

const call = (pair: CryptoKeyPair) =>
  createDpopProof({
    key: pair,
    method: "GET",
    url: ordersUrl,
    accessToken: token,
  });

const fresh = await call(key);
await listOrders("With its key:", fresh);
await listOrders("Same proof again:", fresh);

// 3. Someone who stole the token, with a key of their own.
const thief = await newKey();
await listOrders("Stolen token:", await call(thief));
await listOrders("No proof:");
