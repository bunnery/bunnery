import { verifyRequestSignature } from "@bunnery/signatures/server";
import { createPublicKey } from "node:crypto";
import type { JsonWebKey, KeyObject } from "node:crypto";

// Each device's public key, by its key id.
const devices = new Map<string, KeyObject>();
const keys = (keyId: string) => devices.get(keyId);
const options = { alg: "ed25519", keys } as const;
const origin = "http://localhost:3000";

const html = `<!doctype html><title>Orders</title>
<script type="module" src="/page.js"></script>`;
const type = { "content-type": "text/html" };

interface Device {
  keyId: string;
  jwk: JsonWebKey;
}

async function register(request: Request) {
  const { keyId, jwk } = (await request.json()) as Device;
  const key = createPublicKey({ key: jwk, format: "jwk" });
  devices.set(keyId, key);
  return new Response(null, { status: 201 });
}

async function order(request: Request) {
  const parts = {
    method: request.method,
    url: `${origin}/orders`,
    headers: request.headers,
    body: await request.bytes(),
  };
  const result = verifyRequestSignature(parts, options);
  if (!result.ok) {
    return new Response(result.code, { status: 401 });
  }
  return new Response("signed by this device");
}

Bun.serve({
  port: 3000,
  routes: {
    "/": new Response(html, { headers: type }),
    "/page.js": new Response(Bun.file("public/page.js")),
    "/devices": { POST: register },
    "/orders": { POST: order },
  },
});

console.log("Listening on http://localhost:3000");
