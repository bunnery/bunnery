import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { forwardedClientCertificate } from "@bunnery/common/mtls";
import type { PartnerClient, PartnerToken } from "@bunnery/security/partners";
import { partnerOf, partnerVerification } from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { z } from "zod";

const Saved = z.object({
  mobileSecret: z.object({ keyId: z.string(), sha256: z.string() }),
  reportsThumbprint: z.string(),
});
const file = Bun.file("clients.json");
const saved = Saved.parse(await file.json());

const signing = { alg: "off" } as const;
// A token bound to the DPoP key the client proves.
const mobile: PartnerClient = {
  id: "example-mobile",
  active: true,
  revision: 1,
  clientAuth: {
    method: "client_secret",
    secrets: [saved.mobileSecret],
  },
  requestSigning: signing,
  tokenBinding: { mode: "dpop" },
  ipAllowlist: [],
};
// A token bound to the certificate it signed in with.
const thumbprint = saved.reportsThumbprint;
const reports: PartnerClient = {
  id: "example-reports",
  active: true,
  revision: 1,
  clientAuth: {
    method: "tls_client_auth",
    thumbprints: [{ keyId: "cert-1", thumbprint }],
  },
  requestSigning: signing,
  tokenBinding: { mode: "certificate" },
  ipAllowlist: [],
};
const clients = new Map([
  [mobile.id, mobile],
  [reports.id, reports],
]);

// Keep each token's confirmation: what it is bound to.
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
  publicOrigin: origin,
  tokenEndpoint: `${origin}/oauth/token`,
  replay: memoryReplayStore(),
});

const app = new BunHttpAdapter();
// Your proxy checks the certificate and passes it on in
// Envoy's header. Only the proxy's header counts.
const local = ["127.0.0.1", "::1"];
const envoy = { from: "envoy", proxies: local } as const;
app.use(forwardedClientCertificate(envoy));

const endpoint = partners.tokenEndpoint((issued) => {
  const token = crypto.randomUUID();
  tokens.set(token, {
    clientId: issued.client.id,
    confirmation: issued.confirmation,
    issuedAt: Date.now(),
  });
  return { access_token: token, token_type: issued.tokenType };
});
app.post("/oauth/token", endpoint);

app.use("/partner/reports", partners.requests());
app.get("/partner/reports", (req, res) => {
  res.json({ binding: partnerOf(req)?.binding });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
