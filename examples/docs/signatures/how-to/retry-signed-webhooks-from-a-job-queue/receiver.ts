import {
  memoryReplayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { Buffer } from "node:buffer";

const encoded = Bun.env.WEBHOOK_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");
const keys = () => secret;
const options = { alg: "hmac-sha256", keys } as const;
const replay = memoryReplayStore();
const origin = "http://localhost:4000";

let deliveries = 0;
const answer = (status: number, text?: string) =>
  new Response(text ?? null, { status });

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const parts = {
      method: request.method,
      url: origin + pathname,
      headers: request.headers,
      body: await request.bytes(),
    };
    const result = verifyRequestSignature(parts, options);
    if (!result.ok) return answer(401, result.code);
    const id = `sig:${result.keyId}:${result.nonce}`;
    const ttl = result.nonceTtlMs;
    const fresh = await replay.claim(id, ttl);
    if (!fresh) return answer(401, "signature-replay");

    // The first delivery fails, as a busy receiver's can.
    deliveries += 1;
    console.log(`Delivery ${deliveries}: signed`);
    return answer(deliveries === 1 ? 503 : 204);
  },
});

console.log(`Receiving on ${server.url}`);
