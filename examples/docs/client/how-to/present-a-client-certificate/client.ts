import { createClient, NetworkError } from "@bunnery/client";
import { BunHttpAdapter } from "@bunnery/common";
import { mtls } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";

// A throwaway CA, a server certificate and two clients'.
const ca = testCa();
const server = ca.server();
const billing = ca.client("billing-api");
const orders = ca.client("orders-api");

// The API: only a client with a certificate from `ca`.
const app = new BunHttpAdapter(0, {
  server: {
    tls: mtls({
      cert: server.cert,
      key: server.key,
      clientCa: ca.cert,
    }),
  },
});
app.get("/health", (req, res) => {
  res.json({ ok: true });
});
await app.listen(0, "127.0.0.1");

interface Routes {
  "GET /health": { responses: { 200: { ok: boolean } } };
}

// By default, calls present billing-api's certificate.
const { cert, key } = billing;
const api = createClient<Routes>({
  baseUrl: `https://localhost:${app.listeningPort}`,
  tls: { ca: ca.cert, cert, key },
});

const first = await api.get("/health");
console.log("billing-api:", first.status);

// One call as orders-api: its tls replaces the client's.
const second = await api.get("/health", {
  tls: { ca: ca.cert, cert: orders.cert, key: orders.key },
});
console.log("orders-api:", second.status);

// Without a certificate, the server refuses the connection.
const noCert = { ca: ca.cert };
try {
  await api.get("/health", { tls: noCert, retry: false });
} catch (error) {
  if (!(error instanceof NetworkError)) throw error;
  console.log("no certificate:", error.message);
}

await app.close();
ca.cleanup();
