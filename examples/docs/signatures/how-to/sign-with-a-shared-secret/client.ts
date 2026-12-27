import { signRequest } from "@bunnery/signatures";
import { Buffer } from "node:buffer";

const encoded = Bun.env.SIGNING_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");

const invoice = () =>
  new Request("http://localhost:3000/invoices", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: 120 }),
  });

// Sends a signed request as it is: URL, headers and body.
async function send(label: string, request: Request) {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: await request.clone().arrayBuffer(),
  });
  const { status } = response;
  console.log(label, status, await response.json());
}

// Sign last, then send exactly what was signed.
const signed = await signRequest(invoice(), {
  alg: "hmac-sha256",
  key: secret,
  keyId: "billing",
});
console.log([...signed.headers.keys()]);
await send("Signed:", signed);
await send("Sent again:", signed);

// Signed with a secret the server does not hold.
const other = crypto.getRandomValues(new Uint8Array(32));
const forged = await signRequest(invoice(), {
  alg: "hmac-sha256",
  key: other,
  keyId: "billing",
});
await send("Other secret:", forged);

// A secret under 32 bytes is refused at once.
const short = crypto.getRandomValues(new Uint8Array(16));
try {
  await signRequest(invoice(), {
    alg: "hmac-sha256",
    key: short,
    keyId: "billing",
  });
} catch (error) {
  if (!(error instanceof Error)) throw error;
  console.log("Short secret:", error.name);
}
