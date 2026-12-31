import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import type { PartnerClient, PartnerToken } from "@bunnery/security/partners";
import { partnerOf, partnerVerification } from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { z } from "zod";

// What keys.ts left for you: a public key and a hash.
const Saved = z.object({
  signing: z.object({
    kty: z.literal("OKP"),
    crv: z.literal("Ed25519"),
    x: z.string(),
  }),
  secret: z.object({ keyId: z.string(), sha256: z.string() }),
});
const file = Bun.file("partner-client.json");
const saved = Saved.parse(await file.json());

const client: PartnerClient = {
  id: "example-orders",
  active: true,
  revision: 1,
  clientAuth: { method: "client_secret", secrets: [saved.secret] },
  // Every call must be signed with this key.
  requestSigning: {
    alg: "ed25519",
    keys: [{ keyId: "orders-1", jwk: saved.signing }],
  },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};

const tokens = new Map<string, PartnerToken>();
function tokenOf(req: BunRequest) {
  const header = req.getHeader("authorization") ?? "";
  return tokens.get(header.replace(/^Bearer /, ""));
}

const origin = "http://localhost:3000";
const partners = partnerVerification({
  clients: (id) => (id === client.id ? client : undefined),
  token: tokenOf,
  publicOrigin: origin,
  tokenEndpoint: `${origin}/oauth/token`,
  replay: memoryReplayStore(),
});

const app = new BunHttpAdapter();
const endpoint = partners.tokenEndpoint((issued) => {
  const token = crypto.randomUUID();
  tokens.set(token, { clientId: issued.client.id });
  return { access_token: token, token_type: issued.tokenType };
});
app.post("/oauth/token", endpoint);

// Orders: the client's own signature is enough.
app.use("/partner/orders", partners.requests());
app.get("/partner/orders", (req, res) => {
  res.json({ orders: [], keyId: partnerOf(req)?.keyId });
});
app.post("/partner/orders", (_req, res) => {
  res.status(201).json({ created: true });
});

// Payments: the signature must cover Idempotency-Key too.
const payments = { components: ["idempotency-key"] };
app.use("/partner/payments", partners.requests(payments));
app.post("/partner/payments", (_req, res) => {
  res.status(201).json({ paid: true });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
