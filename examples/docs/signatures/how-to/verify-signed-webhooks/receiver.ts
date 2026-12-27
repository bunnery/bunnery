import { BunHttpAdapter } from "@bunnery/common";
import {
  memoryReplayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { createPublicKey } from "node:crypto";
import { z } from "zod";

const PublicJwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
});

// The sender's public key, under the id it signs with.
const saved = Bun.env.SENDER_PUBLIC_KEY ?? "{}";
const jwk = PublicJwk.parse(JSON.parse(saved));
const format = "jwk";
const senderKey = createPublicKey({ key: jwk, format });

function keys(keyId: string) {
  return keyId === "payments-1" ? senderKey : undefined;
}
const options = { alg: "ed25519", keys } as const;

const replay = memoryReplayStore();

// The address the sender calls: the proxy's.
const publicOrigin = "http://localhost:4000";

const app = new BunHttpAdapter();

app.post("/webhooks/payments", async (req, res) => {
  const refuse = (status: number, code: string) =>
    res.status(status).json({ code });

  const parts = {
    method: req.method,
    url: publicOrigin + req.originalUrl,
    headers: req.headersObj,
    body: req.buffer ?? null,
  };
  const result = verifyRequestSignature(parts, options);
  if (!result.ok) return refuse(401, result.code);

  const id = `sig:${result.keyId}:${result.nonce}`;
  let fresh: boolean;
  try {
    fresh = await replay.claim(id, result.nonceTtlMs);
  } catch {
    // The store is full: refuse, never forget a nonce.
    return refuse(503, "try-again-later");
  }
  if (!fresh) return refuse(401, "signature-replay");

  res.json({ received: req.body });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
