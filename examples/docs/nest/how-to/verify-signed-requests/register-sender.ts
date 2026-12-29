// Run once: the sender keeps sender-key.json, the app keeps the public key.
const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
  "sign",
  "verify",
]);
if (!("privateKey" in pair)) throw new TypeError("expected a key pair");
const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
await Bun.write(
  "sender-public.json",
  JSON.stringify({ keyId: "sender-1", x: publicJwk.x }),
);
await Bun.write(
  "sender-key.json",
  JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)),
);
console.log("sender-1 registered");
