import { BunHttpAdapter } from "@bunnery/common";
import type { PartnerClient } from "@bunnery/security/partners";
import { partnerVerification } from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { z } from "zod";

// The secret's hash, and the public key, from clients.json.
const Saved = z.object({
  reports: z.object({ keyId: z.string(), sha256: z.string() }),
  mobile: z.object({
    kty: z.literal("OKP"),
    crv: z.literal("Ed25519"),
    x: z.string(),
  }),
});
const file = Bun.file("clients.json");
const saved = Saved.parse(await file.json());

const off = { alg: "off" } as const;
const reports: PartnerClient = {
  id: "example-reports",
  active: true,
  revision: 1,
  clientAuth: { method: "client_secret", secrets: [saved.reports] },
  requestSigning: off,
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};
const mobile: PartnerClient = {
  id: "example-mobile",
  active: true,
  revision: 1,
  clientAuth: {
    method: "private_key_jwt",
    keys: [{ keyId: "mobile-1", jwk: saved.mobile }],
  },
  requestSigning: off,
  // Its tokens are bound to a DPoP key.
  tokenBinding: { mode: "dpop" },
  ipAllowlist: [],
};
const clients = new Map([
  [reports.id, reports],
  [mobile.id, mobile],
]);

const origin = "http://localhost:3000";
const partners = partnerVerification({
  clients: (id) => clients.get(id),
  token: () => undefined,
  publicOrigin: origin,
  // The URL partners call, exactly as they call it.
  tokenEndpoint: `${origin}/oauth/token`,
  replay: memoryReplayStore(),
});

// The client is checked; the token is yours to make.
const endpoint = partners.tokenEndpoint((issued) => {
  console.log(`Issued a token to ${issued.client.id}`);
  return {
    access_token: crypto.randomUUID(),
    token_type: issued.tokenType,
    expires_in: 600,
    // Store this beside the token: it is the cnf claim.
    ...(issued.confirmation === undefined ? {} : { cnf: issued.confirmation }),
  };
});

const app = new BunHttpAdapter();
app.post("/oauth/token", endpoint);
await app.listen(3000);
console.log("Listening on http://localhost:3000/");
