import { BunHttpAdapter } from "@bunnery/common";
import {
  clientCertificate,
  forwardedClientCertificate,
  requireClientCertificate,
} from "@bunnery/common/mtls";

// The SHA-256 thumbprint of the one partner certificate this route accepts.
const PARTNER = "CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds";

const app = new BunHttpAdapter();

// Believe the certificate header only from the proxy on this computer.
app.use(
  forwardedClientCertificate({
    from: { header: "x-client-cert-sha256", thumbprint: true },
    proxies: "loopback",
  }),
);

app.post(
  "/orders",
  requireClientCertificate({ thumbprints: [PARTNER] }),
  (req, res) => {
    res.send(`Order accepted from ${clientCertificate(req)?.thumbprint}`);
  },
);

// The proxy checked the partner's certificate and forwards its thumbprint.
const partner = await app.fetch("/orders", {
  method: "POST",
  remoteAddress: "127.0.0.1",
  headers: { "x-client-cert-sha256": PARTNER },
});
console.log(partner.status, await partner.text());

// Someone who skips the proxy and writes the header themselves.
const forged = await app.fetch("/orders", {
  method: "POST",
  remoteAddress: "198.51.100.9",
  headers: { "x-client-cert-sha256": PARTNER },
});
console.log(forged.status, ((await forged.json()) as { code: string }).code);
