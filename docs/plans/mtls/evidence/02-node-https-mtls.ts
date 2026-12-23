// Probe 02: does node:https in Bun expose the client certificate per request?
// (req.socket.getPeerCertificate(), authorized, authorizationError)
import https from "node:https";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";

// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const r = (n: string) => readFileSync(`${dir}/${n}`);

for (const rejectUnauthorized of [true, false]) {
  const server = https.createServer(
    { key: r("server.key"), cert: r("server.pem"), ca: r("ca.pem"), requestCert: true, rejectUnauthorized },
    (req, res) => {
      const sock = req.socket as TLSSocket;
      const peer = sock.getPeerCertificate?.(false);
      const out = {
        authorized: sock.authorized,
        authorizationError: String(sock.authorizationError ?? null),
        subject: peer && "subject" in peer ? peer.subject : null,
        subjectaltname: peer && "subjectaltname" in peer ? peer.subjectaltname : null,
        fingerprint256: peer && "fingerprint256" in peer ? peer.fingerprint256 : null,
        serialNumber: peer && "serialNumber" in peer ? peer.serialNumber : null,
        hasRaw: !!(peer && "raw" in peer && peer.raw),
        protocol: sock.getProtocol?.(),
      };
      res.end(JSON.stringify(out));
    },
  );
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as AddressInfo).port;
  console.log(`== node:https requestCert:true rejectUnauthorized:${rejectUnauthorized}`);
  for (const [name, clientTls] of [
    ["trusted client cert", { cert: r("client.pem"), key: r("client.key") }],
    ["no client cert", {}],
    ["untrusted CA cert", { cert: r("rogue.pem"), key: r("rogue.key") }],
  ] as const) {
    try {
      const res = await fetch(`https://localhost:${port}/`, { tls: { ca: r("ca.pem"), ...clientTls } as never, keepalive: false });
      console.log(`  ${name}: ${res.status} ${await res.text()}`);
    } catch (e) {
      console.log(`  ${name}: threw ${(e as { code?: string }).code ?? ""} ${(e as Error).message}`);
    }
  }
  await new Promise<void>((ok) => server.close(() => ok()));
  server.closeAllConnections?.();
}
process.exit(0);
