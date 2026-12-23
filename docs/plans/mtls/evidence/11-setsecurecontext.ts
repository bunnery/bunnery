// Probe 11: does node:https's server.setSecureContext() rotate the client CA in Bun?
import https from "node:https";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const r = (n: string) => readFileSync(`${dir}/${n}`);
const server = https.createServer(
  { key: r("server.key"), cert: r("server.pem"), ca: r("ca2.pem"), requestCert: true, rejectUnauthorized: true },
  (_q, s) => s.end("ok"),
);
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
const port = (server.address() as AddressInfo).port;
const hit = async (n: string) => {
  try { const res = await fetch(`https://localhost:${port}/`, { tls: { ca: r("ca.pem"), cert: r(`${n}.pem`), key: r(`${n}.key`) } as never, keepalive: false }); return `${res.status}`; }
  catch (e) { return `threw ${(e as { code?: string }).code}`; }
};
console.log("before: client(ca)", await hit("client"), " rogue(ca2)", await hit("rogue"));
server.setSecureContext({ key: r("server.key"), cert: r("server.pem"), ca: r("ca.pem") });
console.log("after setSecureContext({ ca: ca }): client(ca)", await hit("client"), " rogue(ca2)", await hit("rogue"));
server.close(); server.closeAllConnections?.();
process.exit(0);
