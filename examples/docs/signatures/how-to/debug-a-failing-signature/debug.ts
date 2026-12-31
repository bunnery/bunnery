import {
  parseSignatureInput,
  signatureBase,
  signRequest,
} from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";

const secret = crypto.getRandomValues(new Uint8Array(32));
const keys = () => secret;
const options = { alg: "hmac-sha256", keys } as const;

// The caller signs for the public address.
const url = "https://api.example.com/orders?page=2";
const signed = await signRequest(new Request(url), {
  alg: "hmac-sha256",
  key: secret,
  keyId: "orders-app",
});

// The caller's side of the base, from what it sent.
const field = signed.headers.get("signature-input") ?? "";
const input = parseSignatureInput(field)?.get("sig1");
const sentBase = input ? signatureBase(signed, input) : "";

// Your server checks a URL: here, the forwarded one.
function check(checkedUrl: string) {
  const parts = {
    method: "GET",
    url: checkedUrl,
    headers: signed.headers,
    body: null,
  };
  return verifyRequestSignature(parts, options);
}

const internal = "http://10.0.0.5:8080/orders?page=2";
const result = check(internal);
console.log("Checked with the internal URL:", result.code);

// Compare the two bases line by line.
if (!result.ok && result.base) {
  const theirs = sentBase.split("\n");
  const ours = result.base.split("\n");
  ours.forEach((line, i) => {
    if (line === theirs[i]) return;
    console.log("Caller signed:", theirs[i]);
    console.log("Server built: ", line);
  });
}

// The fix: check the URL the caller addressed.
const fixed = check(url);
console.log("Checked with the public URL:", fixed.ok);
