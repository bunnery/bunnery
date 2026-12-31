import { jwkThumbprint } from "@bunnery/signatures";
import { Buffer } from "node:buffer";

// RFC 9449's example public key, an ECDSA P-256 key.
const publicJwk = {
  kty: "EC",
  crv: "P-256",
  x: "l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs",
  y: "9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA",
};
console.log("Thumbprint:", await jwkThumbprint(publicJwk));

// Members other than the key's own do not count.
const named = { ...publicJwk, alg: "ES256", kid: "a1" };
const same = await jwkThumbprint(named);
console.log("With alg and kid:", same);

// Hashing the JSON yourself gives another value.
const text = JSON.stringify(named);
const json = new TextEncoder().encode(text);
const hash = await crypto.subtle.digest("SHA-256", json);
const wrong = Buffer.from(hash).toString("base64url");
console.log("JSON hashed:", wrong);

// Your own key pair: both halves give one thumbprint.
const { subtle } = crypto;
const p256 = { name: "ECDSA", namedCurve: "P-256" };
const usages: ("sign" | "verify")[] = ["sign", "verify"];
const pair = await subtle.generateKey(p256, true, usages);
const thumbprintOf = async (key: CryptoKey) =>
  jwkThumbprint(await subtle.exportKey("jwk", key));
const one = await thumbprintOf(pair.publicKey);
const other = await thumbprintOf(pair.privateKey);
console.log("Both halves:", one === other, one.length);
