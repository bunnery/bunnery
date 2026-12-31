// Plays the sender: makes its Ed25519 key pair, and saves
// both halves in .env. A real sender gives you the public
// half only, and keeps the private one.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
const pair = await subtle.generateKey(algorithm, true, ["sign", "verify"]);
// Ed25519 makes a pair: this check tells TypeScript so.
if (!("privateKey" in pair)) throw new TypeError("no pair");

async function jwk(key: CryptoKey) {
  const exported = await subtle.exportKey("jwk", key);
  return JSON.stringify(exported);
}

const lines = [
  `SENDER_PUBLIC_KEY=${await jwk(pair.publicKey)}`,
  `SENDER_PRIVATE_KEY=${await jwk(pair.privateKey)}`,
];
await Bun.write(".env", `${lines.join("\n")}\n`);
console.log("Saved the key pair in .env");
