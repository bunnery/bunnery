import { createClient } from "@bunnery/client";
import type { ClientMiddleware } from "@bunnery/client";
import { dpop, signRequests } from "@bunnery/signatures/client";
import { Buffer } from "node:buffer";

interface Routes {
  "POST /orders": {
    body: { id: string };
    responses: {
      200: { accepted: string; attempt: number };
      401: { code: string };
      503: { code: string };
    };
  };
}

const encoded = Bun.env.SIGNING_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");

// The DPoP key pair: kept for as long as its tokens live.
const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
const pair = await subtle.generateKey(algorithm, false, ["sign", "verify"]);
// Ed25519 makes a pair: this check tells TypeScript so.
if (!("privateKey" in pair)) throw new TypeError("no pair");

const proving = dpop({ key: pair });
const signing = signRequests({
  alg: "hmac-sha256",
  key: secret,
  keyId: "orders-app",
  components: ["authorization", "dpop"],
});

const clientWith = (middleware: ClientMiddleware[]) =>
  createClient<Routes>({
    baseUrl: "http://localhost:3000",
    auth: { token: () => "demo-token-not-a-real-secret" },
    // Send a POST again once, 100 ms after a 503.
    retry: {
      attempts: 1,
      methods: ["POST"],
      on: [503],
      baseMs: 100,
      jitter: 0,
    },
    middleware,
  });

// The signer last: nothing after it changes the request.
const api = clientWith([proving, signing]);
const order = await api.post("/orders", {
  body: { id: "order-1" },
});
console.log("Signer last:", order.status, order.data);

// The signer first: dpop() then rewrites Authorization.
const early = signRequests({
  alg: "hmac-sha256",
  key: secret,
  keyId: "orders-app",
  components: ["authorization"],
});
const wrong = clientWith([early, proving]);
const refused = await wrong.post("/orders", {
  body: { id: "order-2" },
});
const { status, error } = refused;
console.log("Signer first:", status, error);
