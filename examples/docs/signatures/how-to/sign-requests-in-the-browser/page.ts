import { signRequest } from "@bunnery/signatures";

// Runs in the page: it uses only fetch and WebCrypto.
const origin = "http://localhost:3000";

// A key pair the page can sign with, and nobody can read.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
const pair = await subtle.generateKey(algorithm, false, ["sign", "verify"]);
// Ed25519 makes a pair: this check tells TypeScript so.
if (!("privateKey" in pair)) throw new TypeError("no pair");

// Register the public half once, under a device id.
const keyId = crypto.randomUUID();
const jwk = await subtle.exportKey("jwk", pair.publicKey);
const registered = await fetch(`${origin}/devices`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ keyId, jwk }),
});
console.log("Registered:", registered.status);

// Sign each call with the private half.
const order = new Request(`${origin}/orders`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ item: "bread" }),
});
const key = pair.privateKey;
const options = { alg: "ed25519", key, keyId } as const;
const signed = await signRequest(order, options);
const response = await fetch(signed);
const text = await response.text();
console.log("Order:", response.status, text);
