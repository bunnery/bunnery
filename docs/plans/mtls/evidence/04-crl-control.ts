// Probe 04: negative control for probe 03's CRL result.
// The same server with and without `crl`, against a revoked (client) and an
// unrevoked (client2) certificate from the same CA. Also node:https with crl.
import https from "node:https";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";

// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const f = (n: string) => Bun.file(`${dir}/${n}`);
const ca = await f("ca.pem").text();
const crl = await f("ca.crl").text();

async function attempt(port: number, name: string, c: string) {
  try {
    const r = await fetch(`https://localhost:${port}/`, { tls: { ca, cert: f(`${c}.pem`), key: f(`${c}.key`) } as never, keepalive: false });
    console.log(`  ${name}: ${r.status}`);
  } catch (e) {
    console.log(`  ${name}: threw ${(e as { code?: string }).code ?? ""}`);
  }
}

for (const withCrl of [false, true]) {
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    tls: { key: f("server.key"), cert: f("server.pem"), ca: f("ca.pem"), requestCert: true, rejectUnauthorized: true, ...(withCrl ? { crl } : {}) } as never,
    fetch: () => new Response("ok"),
  });
  console.log(`== Bun.serve crl=${withCrl}`);
  await attempt(server.port, "revoked   (client) ", "client");
  await attempt(server.port, "unrevoked (client2)", "client2");
  server.stop(true);
}

for (const withCrl of [false, true]) {
  const server = https.createServer(
    { key: readFileSync(`${dir}/server.key`), cert: readFileSync(`${dir}/server.pem`), ca: readFileSync(`${dir}/ca.pem`), requestCert: true, rejectUnauthorized: true, ...(withCrl ? { crl } : {}) },
    (_req, res) => res.end("ok"),
  );
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as AddressInfo).port;
  console.log(`== node:https crl=${withCrl}`);
  await attempt(port, "revoked   (client) ", "client");
  await attempt(port, "unrevoked (client2)", "client2");
  server.close();
  server.closeAllConnections?.();
}
process.exit(0);
