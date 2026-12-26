// The client makes its key pair once. It keeps the private
// half in .env, and sends the public half to the server.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
const pair = (await subtle.generateKey(algorithm, true, [
  "sign",
  "verify",
])) as CryptoKeyPair;

const { privateKey } = pair;
const jwk = await subtle.exportKey("jwk", privateKey);
const value = JSON.stringify(jwk);
await Bun.write(".env", `CLIENT_PRIVATE_KEY=${value}\n`);

const { kty, crv, x } = jwk;
const publicJwk = JSON.stringify({ kty, crv, x });
await Bun.write("orders-app.json", publicJwk);
console.log("Private key in .env");
console.log("Public key in orders-app.json");
