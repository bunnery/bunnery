import { BunHttpAdapter } from "@bunnery/common";
import { clientCertificate, mtls } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";

// A throwaway CA, a server certificate and one client certificate.
const ca = testCa();
const server = ca.server();
const client = ca.client("billing-api");

const app = new BunHttpAdapter(0, {
  server: {
    tls: mtls({ cert: server.cert, key: server.key, clientCa: ca.cert }),
  },
});
app.get("/whoami", (req, res) => {
  res.send(`Verified by the ${clientCertificate(req)?.source}`);
});
await app.listen(0, "127.0.0.1");
const url = `https://localhost:${app.listeningPort}/whoami`;

// With the client certificate: the handshake passes.
const ok = await fetch(url, {
  tls: { ca: ca.cert, cert: client.cert, key: client.key },
});
console.log(ok.status, await ok.text());

// Without one: Bun refuses at the handshake, before any route runs.
try {
  await fetch(url, { tls: { ca: ca.cert } });
} catch {
  console.log("refused without a certificate");
}

await app.close();
ca.cleanup();
