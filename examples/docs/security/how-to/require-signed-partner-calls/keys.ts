import { issueClientSecret } from "@bunnery/security/partners";

// The partner makes its signing key and keeps the private
// half. You make its client secret and keep only a hash.
// One script plays both sides here.
const { subtle } = crypto;
const ed25519 = { name: "Ed25519" };
const pair = await subtle.generateKey(ed25519, true, ["sign", "verify"]);
// Ed25519 makes a pair: this check tells TypeScript.
if (!("privateKey" in pair)) throw new TypeError("no pair");
const jwk = await subtle.exportKey("jwk", pair.privateKey);
const { kty, crv, x } = jwk;
const { secret, credential } = issueClientSecret();

// The partner's side: its private key and its secret.
const env = [
  `PARTNER_SIGNING_KEY=${JSON.stringify(jwk)}`,
  `PARTNER_CLIENT_SECRET=${secret}`,
];
await Bun.write(".env", `${env.join("\n")}\n`);

// Your side: the public key, and the secret's hash.
const client = { signing: { kty, crv, x }, secret: credential };
await Bun.write("partner-client.json", JSON.stringify(client));
console.log("The partner's keys in .env");
console.log("Yours in partner-client.json");
