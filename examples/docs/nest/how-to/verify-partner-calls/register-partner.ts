// Run once, when a partner signs up. The partner keeps partner-key.json
// and its secret; the server keeps only the public key and a hash.
import { issueClientSecret } from "@bunnery/security/partners";

const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
  "sign",
  "verify",
]);
if (!("privateKey" in pair)) throw new TypeError("expected a key pair");
const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const { secret, credential } = issueClientSecret({ keyId: "acme-secret-1" });

// What the server stores about the partner.
await Bun.write(
  "partner.json",
  JSON.stringify({ x: publicJwk.x, credential }, null, 2),
);
// What the partner is handed, once.
await Bun.write(
  "partner-key.json",
  JSON.stringify({ jwk: privateJwk, secret }, null, 2),
);
console.log("partner acme registered");
