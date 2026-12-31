import { BunHttpAdapter, validate } from "@bunnery/common";
import {
  memoryReplayStore,
  verifyDpopProof,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { Buffer } from "node:buffer";
import { z } from "zod";

const Order = z.object({ id: z.string() });

const encoded = Bun.env.SIGNING_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");
function keys(keyId: string) {
  return keyId === "orders-app" ? secret : undefined;
}
// The token and its proof must be signed too.
const components = ["authorization", "dpop"];
const base = { alg: "hmac-sha256", keys } as const;
const options = { ...base, components };

const origin = "http://localhost:3000";
const replay = memoryReplayStore();
const attempts = new Map<string, number>();

const app = new BunHttpAdapter();

const order = validate({ body: Order });
app.post("/orders", order, async (req, res) => {
  const url = origin + req.originalUrl;
  const signature = verifyRequestSignature(
    {
      method: req.method,
      url,
      headers: req.headersObj,
      body: req.buffer ?? null,
    },
    options,
  );
  if (!signature.ok) {
    return res.status(401).json({ code: signature.code });
  }

  const header = req.get("authorization") ?? "";
  const accessToken = header.replace(/^DPoP /, "");
  const proof = verifyDpopProof(req.get("dpop") ?? "", {
    method: req.method,
    url,
    accessToken,
  });
  if (!proof.ok) {
    return res.status(401).json({ code: proof.code });
  }

  // Each nonce and each proof is accepted once.
  const ttl = signature.nonceTtlMs;
  const { keyId } = signature;
  const nonce = `sig:${keyId}:${signature.nonce}`;
  const jti = `dpop:${proof.jkt}:${proof.jti}`;
  const once = await replay.claim(nonce, ttl);
  const fresh = once && (await replay.claim(jti, 330_000));
  if (!fresh) {
    return res.status(401).json({ code: "replayed" });
  }

  const { id } = req.body;
  const attempt = (attempts.get(id) ?? 0) + 1;
  attempts.set(id, attempt);
  const scheme = header.split(" ")[0];
  console.log(`${id}, attempt ${attempt}: ${scheme}`);

  // The first attempt fails, as a busy server's can.
  if (attempt === 1) {
    return res.status(503).json({ code: "try-again" });
  }
  res.json({ accepted: id, attempt });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
