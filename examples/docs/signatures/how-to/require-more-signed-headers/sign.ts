import { signRequest } from "@bunnery/signatures";
import type { SignRequestOptions } from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import type { VerifyRequestSignatureOptions } from "@bunnery/signatures/server";

// Two callers' secrets, by key id.
const secrets = new Map([
  ["partner", crypto.getRandomValues(new Uint8Array(32))],
  ["gateway", crypto.getRandomValues(new Uint8Array(32))],
]);
const keys = (keyId: string) => secrets.get(keyId);
const base = { alg: "hmac-sha256", keys } as const;

const payment = () =>
  new Request("https://api.example.com/payments", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": "order-1001",
    },
    body: JSON.stringify({ amount: 120 }),
  });

type Extra = Partial<SignRequestOptions>;
function sign(req: Request, keyId: string, extra: Extra) {
  const key = secrets.get(keyId) ?? new Uint8Array(32);
  const alg = "hmac-sha256";
  return signRequest(req, { alg, key, keyId, ...extra });
}

// What the server answers: the key id, or the refusal.
type Rules = Partial<VerifyRequestSignatureOptions>;
async function outcome(req: Request, rules: Rules) {
  const parts = {
    method: req.method,
    url: req.url,
    headers: req.headers,
    body: await req.clone().bytes(),
  };
  const options = { ...base, ...rules };
  const result = verifyRequestSignature(parts, options);
  return result.ok ? result.keyId : result.code;
}

// The payments route needs the idempotency key signed.
const components = ["idempotency-key"];
const strict: Rules = { components };

const plain = await sign(payment(), "partner", {});
console.log("Not covered:", await outcome(plain, strict));

const opts = { components };
const covered = await sign(payment(), "partner", opts);
console.log("Covered:", await outcome(covered, strict));

// The key changed after signing.
const headers = new Headers(covered.headers);
headers.set("idempotency-key", "order-1002");
const changed = new Request(covered, { headers });
console.log("Changed:", await outcome(changed, strict));

// Two signatures on one request, told apart by tag.
const tagged = await sign(payment(), "partner", {
  tag: "payment",
  components,
});
const both = await sign(tagged, "gateway", {
  tag: "gateway",
  label: "sig2",
});
const forPayment = { ...strict, tag: "payment" };
const forGateway = { tag: "gateway" };
console.log("No tag:", await outcome(both, strict));
console.log("payment:", await outcome(both, forPayment));
console.log("gateway:", await outcome(both, forGateway));
