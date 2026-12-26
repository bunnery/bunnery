import {
  memoryReplayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { createPublicKey } from "node:crypto";
import type { JsonWebKey, KeyObject } from "node:crypto";

// Your customer's side: load the sender's public keys.
const source = "http://localhost:3000/webhook-keys";
interface Published {
  keys: (JsonWebKey & { kid: string })[];
}
const response = await fetch(source);
const list = (await response.json()) as Published;

const format = "jwk";
const known = new Map<string, KeyObject>();
for (const { kid, ...jwk } of list.keys) {
  known.set(kid, createPublicKey({ key: jwk, format }));
}
const keys = (keyId: string) => known.get(keyId);
const options = { alg: "ed25519", keys } as const;
const replay = memoryReplayStore();

// The address the sender calls.
const origin = "http://localhost:4000";

function refuse(code: string) {
  return Response.json({ code }, { status: 401 });
}

const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    const body = await request.bytes();
    const { pathname } = new URL(request.url);
    const parts = {
      method: request.method,
      url: origin + pathname,
      headers: request.headers,
      body,
    };
    const result = verifyRequestSignature(parts, options);
    if (!result.ok) return refuse(result.code);

    const id = `sig:${result.keyId}:${result.nonce}`;
    const ttl = result.nonceTtlMs;
    const fresh = await replay.claim(id, ttl);
    if (!fresh) return refuse("signature-replay");

    const text = new TextDecoder().decode(body);
    console.log(`Accepted ${text}`);
    return new Response(null, { status: 204 });
  },
});

console.log(`Receiving on ${server.url}`);
