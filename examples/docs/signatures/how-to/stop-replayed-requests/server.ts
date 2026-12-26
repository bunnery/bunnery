import { createCache, sqliteDriver } from "@bunnery/cache";
import {
  replayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { Buffer } from "node:buffer";

const encoded = Bun.env.SIGNING_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");

function keys(keyId: string) {
  return keyId === "billing" ? secret : undefined;
}
const options = { alg: "hmac-sha256", keys } as const;

// Every server claims nonces in one shared file.
const driver = sqliteDriver({ path: "replay.sqlite" });
const replay = replayStore(createCache({ driver }));

// The address callers use, whichever server answers.
const origin = "http://localhost:3000";
const port = Number(Bun.argv[2] ?? 3000);

function answer(status: number, body: object) {
  return Response.json(body, { status });
}
const refuse = (code: string) => answer(401, { code });

let payments = 0;

Bun.serve({
  port,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const parts = {
      method: request.method,
      url: origin + pathname,
      headers: request.headers,
      body: await request.bytes(),
    };
    const result = verifyRequestSignature(parts, options);
    if (!result.ok) return refuse(result.code);

    // One id per client and nonce, kept while it is valid.
    const id = `sig:${result.keyId}:${result.nonce}`;
    let fresh: boolean;
    try {
      fresh = await replay.claim(id, result.nonceTtlMs);
    } catch {
      // The store cannot answer: refuse the request.
      return answer(503, { code: "try-again-later" });
    }
    if (!fresh) return refuse("signature-replay");

    payments += 1;
    return answer(200, { payments });
  },
});

console.log(`Listening on http://localhost:${port}`);
