import { BunHttpAdapter } from "@bunnery/common";
import type { ForwardedCertificatePreset } from "@bunnery/common/mtls";
import {
  clientCertificate,
  forwardedClientCertificate,
} from "@bunnery/common/mtls";

// from: the proxy's format. proxies: the only peers whose
// certificate header is believed.
export function makeApp(from: ForwardedCertificatePreset) {
  const app = new BunHttpAdapter();
  app.use(forwardedClientCertificate({ from, proxies: "loopback" }));

  app.get("/whoami", (req, res) => {
    const seen = clientCertificate(req);
    if (!seen) {
      return res.status(401).json({ error: "No client certificate" });
    }
    res.json({ subject: seen.subject, uris: seen.uris });
  });
  return app;
}
