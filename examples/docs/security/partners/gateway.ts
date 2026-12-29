import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import type { PartnerClient, PartnerToken } from "@bunnery/security/partners";
import { partnerOf, partnerVerification } from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { z } from "zod";

// The public keys the partner sent you.
const Jwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
});
const Keys = z.object({ login: Jwk, signing: Jwk });
const file = Bun.file("partner-keys.json");
const keys = Keys.parse(await file.json());

// One partner's client, with its four settings.
const client: PartnerClient = {
  id: "example-orders",
  partner: "example-partner",
  active: true,
  revision: 1,
  // 1. How it signs in at the token endpoint.
  clientAuth: {
    method: "private_key_jwt",
    keys: [{ keyId: "login-1", jwk: keys.login }],
  },
  // 2. How it signs each call.
  requestSigning: {
    alg: "ed25519",
    keys: [{ keyId: "signing-1", jwk: keys.signing }],
  },
  // 3. What its tokens are bound to.
  tokenBinding: { mode: "dpop" },
  // 4. Where it may call from.
  ipAllowlist: ["203.0.113.0/24"],
};
const clients = new Map([[client.id, client]]);

// The tokens you issued. Yours could be signed JWTs.
const tokens = new Map<string, PartnerToken>();
function tokenOf(req: BunRequest) {
  const header = req.getHeader("authorization") ?? "";
  const token = header.replace(/^(Bearer|DPoP) /, "");
  return tokens.get(token);
}

const origin = "http://localhost:3000";
const partners = partnerVerification({
  clients: (id) => clients.get(id),
  token: tokenOf,
  // The address partners call, and sign.
  publicOrigin: origin,
  tokenEndpoint: `${origin}/oauth/token`,
  // The proxy whose X-Forwarded-For counts.
  proxies: ["127.0.0.1", "::1"],
  replay: memoryReplayStore(),
});

const app = new BunHttpAdapter();

const endpoint = partners.tokenEndpoint((issued) => {
  const token = crypto.randomUUID();
  tokens.set(token, {
    clientId: issued.client.id,
    confirmation: issued.confirmation,
    issuedAt: Date.now(),
  });
  return {
    access_token: token,
    token_type: issued.tokenType,
    expires_in: 600,
  };
});
app.post("/oauth/token", endpoint);

app.use("/partner/orders", partners.requests());
app.get("/partner/orders", (req, res) => {
  const partner = partnerOf(req);
  res.json({ orders: [], for: partner?.client.partner });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
