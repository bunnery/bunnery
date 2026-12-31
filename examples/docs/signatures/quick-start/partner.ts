import { signRequest } from "@bunnery/signatures";

// The partner's key pair. In real use the partner makes it once, keeps the
// private half, and sends you the public half.
async function newPair() {
  const made = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ]);
  // Ed25519 makes a pair: this check tells TypeScript so.
  if ("privateKey" in made) return made;
  throw new TypeError("no pair");
}
export const keys = await newPair();

// What the partner does before each call: sign the request as it will be sent.
export function signedOrder(body: string): Promise<Request> {
  return signRequest(
    new Request("https://api.example.com/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }),
    { alg: "ed25519", key: keys.privateKey, keyId: "partner-key-1" },
  );
}
