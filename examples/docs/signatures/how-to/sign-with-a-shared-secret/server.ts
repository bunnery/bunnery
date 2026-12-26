import {
  memoryReplayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { Buffer } from "node:buffer";

// The secret both sides hold: 32 bytes or more.
const encoded = Bun.env.SIGNING_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");

function keys(keyId: string) {
  return keyId === "billing" ? secret : undefined;
}
const options = { alg: "hmac-sha256", keys } as const;

// Each nonce is accepted once.
const replay = memoryReplayStore();

// The address callers use, never one read from a header.
const origin = "http://localhost:3000";

function refuse(code: string) {
  return Response.json({ code }, { status: 401 });
}

const server = Bun.serve({
  port: 3000,
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    const parts = {
      method: request.method,
      url: origin + pathname + search,
      headers: request.headers,
      body: await request.bytes(),
    };
    const result = verifyRequestSignature(parts, options);
    if (!result.ok) return refuse(result.code);

    const id = `sig:${result.keyId}:${result.nonce}`;
    const ttl = result.nonceTtlMs;
    const fresh = await replay.claim(id, ttl);
    if (!fresh) return refuse("signature-replay");

    return Response.json({ signedBy: result.keyId });
  },
});

console.log(`Listening on ${server.url}`);
