import {
  parseSignatureInput,
  signatureBase,
  signRequest,
} from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";

// A secret both sides hold, so the server can check below.
const secret = crypto.getRandomValues(new Uint8Array(32));

const origin = "https://api.example.com";
const url = `${origin}/orders?page=2&size=10`;
const order = new Request(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: '{"item":"bread"}',
});

// A fixed time and nonce, so the output matches.
const now = Date.UTC(2027, 0, 4, 9);
const signed = await signRequest(order, {
  alg: "hmac-sha256",
  key: secret,
  keyId: "orders-app",
  tag: "orders",
  nonce: "a1b2c3",
  now,
});

// 1. The fields signRequest added.
const { headers } = signed;
const digest = headers.get("content-digest");
console.log("Content-Digest:", digest);
const field = headers.get("signature-input") ?? "";
console.log("Signature-Input:", field);
const signature = headers.get("signature") ?? "";
console.log("Signature:", signature.length, "characters");

// 2. The same field, read back.
const input = parseSignatureInput(field)?.get("sig1");
console.log(input?.components, input?.params);

// 3. The text that was signed.
if (input) console.log(signatureBase(signed, input));

// 4. The query re-ordered on the way: the base differs.
const reordered = `${origin}/orders?size=10&page=2`;
const parts = {
  method: "POST",
  url: reordered,
  headers,
  body: await signed.bytes(),
};
const keys = () => secret;
const options = { alg: "hmac-sha256", keys, now } as const;
const result = verifyRequestSignature(parts, options);
if (!result.ok) {
  console.log(result.code);
  console.log(result.base);
}
