// Makes the key pair your app signs webhooks with, and
// saves the private half in .env. Run it once.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
const pair = await subtle.generateKey(algorithm, true, ["sign", "verify"]);
// Ed25519 makes a pair: this check tells TypeScript so.
if (!("privateKey" in pair)) throw new TypeError("no pair");

const { privateKey } = pair;
const jwk = await subtle.exportKey("jwk", privateKey);
const value = JSON.stringify(jwk);
await Bun.write(".env", `WEBHOOK_SIGNING_KEY=${value}\n`);
console.log("Saved the private key in .env");
