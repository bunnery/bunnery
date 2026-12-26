import { createDpopProof } from "@bunnery/signatures";

const origin = "http://localhost:3000";
const tokenUrl = `${origin}/token`;
const ordersUrl = `${origin}/orders`;

// A key pair the client cannot export, only use.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
const newKey = async () =>
  (await subtle.generateKey(algorithm, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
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
const { token, type } = (await issued.json()) as {
  token: string;
  type: string;
};
console.log("Token:", issued.status, type);

// 2. Call the API: the token, and a proof for this call.
async function listOrders(label: string, proof?: string) {
  const headers: Record<string, string> = {
    authorization: `DPoP ${token}`,
  };
  if (proof) headers.dpop = proof;
  const response = await fetch(ordersUrl, { headers });
  const body = await response.json();
  console.log(label, response.status, body);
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
