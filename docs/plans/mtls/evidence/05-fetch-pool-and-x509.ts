// Probe 05:
// (a) fetch's keep-alive pool: does a request with client cert B reuse a
//     connection opened with client cert A? (node:https server reports the
//     peer fingerprint and the client port of each request)
// (b) node:crypto X509Certificate on a forwarded PEM (proxy mode): parse,
//     fingerprint, SAN, issuer check, signature check, validity; and an
//     Envoy x-forwarded-client-cert value parsed by hand.
import https from "node:https";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";

// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const r = (n: string) => readFileSync(`${dir}/${n}`);

// (a)
{
  const server = https.createServer(
    { key: r("server.key"), cert: r("server.pem"), ca: r("ca.pem"), requestCert: true, rejectUnauthorized: true },
    (req, res) => {
      const s = req.socket as TLSSocket;
      res.end(`${s.getPeerCertificate().subject?.CN} port=${s.remotePort}`);
    },
  );
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `https://localhost:${(server.address() as AddressInfo).port}/`;
  console.log("== (a) fetch pool with two client certs, keepalive on");
  for (const c of ["client", "client2", "client", "client2"]) {
    const res = await fetch(url, { tls: { ca: r("ca.pem"), cert: r(`${c}.pem`), key: r(`${c}.key`) } as never });
    console.log(`  asked as ${c.padEnd(7)} -> server saw ${await res.text()}`);
  }
  server.close();
  server.closeAllConnections?.();
}

// (b)
{
  console.log("== (b) X509Certificate on a forwarded PEM");
  const pem = r("client.pem").toString();
  const x = new X509Certificate(pem);
  const ca = new X509Certificate(r("ca.pem"));
  const other = new X509Certificate(r("ca2.pem"));
  console.log({
    subject: x.subject,
    subjectAltName: x.subjectAltName,
    fingerprint256: x.fingerprint256,
    serialNumber: x.serialNumber,
    validFrom: x.validFrom,
    validTo: x.validTo,
    keyUsage: x.keyUsage,
    checkIssued_ca: x.checkIssued(ca),
    verify_caKey: x.verify(ca.publicKey),
    checkIssued_other: x.checkIssued(other),
    verify_otherKey: x.verify(other.publicKey),
    rogueVerifiedByCa: new X509Certificate(r("rogue.pem")).verify(ca.publicKey),
  });
  // Envoy XFCC: By=...;Hash=<hex sha256 of DER>;Cert="<url-encoded PEM>";URI=...;DNS=...
  const xfcc = `By=spiffe://example.test/ns/prod/sa/gateway;Hash=${x.fingerprint256.replaceAll(":", "").toLowerCase()};Cert="${encodeURIComponent(pem)}";URI=spiffe://example.test/ns/prod/sa/billing-api`;
  const fields = new Map<string, string>();
  for (const m of xfcc.matchAll(/([A-Za-z]+)=("(?:[^"\\]|\\.)*"|[^;,]*)/g)) {
    fields.set(m[1]!, m[2]!.startsWith('"') ? m[2]!.slice(1, -1) : m[2]!);
  }
  const fromHeader = new X509Certificate(decodeURIComponent(fields.get("Cert")!));
  console.log("  xfcc Hash matches parsed cert:", fields.get("Hash") === fromHeader.fingerprint256.replaceAll(":", "").toLowerCase());
  // rough cost of parsing a PEM per request (not a benchmark: one loop, order of magnitude only)
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) new X509Certificate(pem).fingerprint256;
  console.log(`  ~${((performance.now() - t0) / 2000 * 1000).toFixed(1)} µs per parse+fingerprint (2000 iterations, rough)`);
}
process.exit(0);
