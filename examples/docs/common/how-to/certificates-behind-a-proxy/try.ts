import { X509Certificate } from "node:crypto";
import type { ForwardedCertificatePreset } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { makeApp } from "./server";

// A client certificate, as the proxy would have checked it.
const ca = testCa();
const uri = "spiffe://example.test/billing-api";
const { cert: pem } = ca.client("billing-api", { uris: [uri] });
const der = new X509Certificate(pem).raw.toString("base64");

// What each proxy sends: the same certificate, its own way.
const nginx = {
  "x-ssl-client-cert": encodeURIComponent(pem),
  "x-ssl-client-verify": "SUCCESS",
};
const envoy = {
  "x-forwarded-client-cert": `Cert="${encodeURIComponent(pem)}"`,
};
const cloudflare = { "client-cert": `:${der}:` };
type Headers = Record<string, string>;
const proxies: [ForwardedCertificatePreset, Headers][] = [
  ["nginx", nginx],
  ["envoy", envoy],
  ["cloudflare", cloudflare],
];

for (const [from, headers] of proxies) {
  const app = makeApp(from);
  const answer = await app.fetch("/whoami", {
    headers,
    remoteAddress: "127.0.0.1",
  });
  console.log(from.padEnd(10), answer.status, await answer.text());
}

// The same header, sent straight to the app, not via the proxy.
const app = makeApp("nginx");
const forged = await app.fetch("/whoami", {
  headers: nginx,
  remoteAddress: "198.51.100.9",
});
console.log("forged    ", forged.status, await forged.text());

// The proxy sends something that is not a certificate.
const junk = { ...nginx, "x-ssl-client-cert": "nope" };
const broken = await app.fetch("/whoami", {
  headers: junk,
  remoteAddress: "127.0.0.1",
});
console.log("malformed ", broken.status, await broken.text());

ca.cleanup();
