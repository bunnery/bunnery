// Probe 09: a node:https front that verifies the client certificate and
// hands each request to a BunRouter's socket-free fetch(), carrying the
// verified certificate's identity to the handler. No change to @bunnery/common:
// the identity rides in a WeakMap keyed by the web Request object.
// Question answered: does the Request object a handler sees (req.webRequest())
// stay the same object, or does the pipeline rebuild it? If rebuilt, the
// identity must travel another way (a header set by the front after deleting
// any client copy).
import https from "node:https";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { BunRouter } from "../../../../packages/common/lib/index.ts";

// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const r = (n: string) => readFileSync(`${dir}/${n}`);
const identities = new WeakMap<Request, string>();
const HEADER = "x-probe-client-cert-sha256";

const router = new BunRouter();
router.post("/who", (req, res) => {
  res.json({
    viaWeakMap: identities.get(req.webRequest()) ?? null,
    viaHeader: req.getHeader(HEADER),
    ip: req.ip,
    body: req.body,
  });
});

const server = https.createServer(
  { key: r("server.key"), cert: r("server.pem"), ca: r("ca.pem"), requestCert: true, rejectUnauthorized: true },
  async (nreq, nres) => {
    const sock = nreq.socket as TLSSocket;
    const fp = sock.getPeerCertificate().fingerprint256;
    const headers = new Headers();
    for (let i = 0; i < nreq.rawHeaders.length; i += 2) headers.append(nreq.rawHeaders[i]!, nreq.rawHeaders[i + 1]!);
    headers.delete(HEADER); // never believe a client's copy
    headers.set(HEADER, fp);
    const chunks: Buffer[] = [];
    for await (const c of nreq) chunks.push(c as Buffer);
    const request = new Request(`https://${nreq.headers.host}${nreq.url}`, {
      method: nreq.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    identities.set(request, fp);
    const response = await router.fetch(request, { remoteAddress: sock.remoteAddress?.replace(/^::ffff:/, "") });
    nres.writeHead(response.status, Object.fromEntries(response.headers));
    nres.end(Buffer.from(await response.arrayBuffer()));
  },
);
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
const port = (server.address() as AddressInfo).port;
const res = await fetch(`https://localhost:${port}/who`, {
  method: "POST",
  headers: { "content-type": "application/json", [HEADER]: "spoofed-by-client" },
  body: JSON.stringify({ hello: "world" }),
  tls: { ca: r("ca.pem"), cert: r("client.pem"), key: r("client.key") } as never,
  keepalive: false,
});
console.log(res.status, await res.text());
server.close();
server.closeAllConnections?.();
process.exit(0);
