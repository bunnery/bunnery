import { testCa } from "@bunnery/common/mtls/testing";

// A throwaway certificate authority, made with openssl:
// one certificate for the control plane, one for the
// agent, and one from the same authority for a stranger.
const ca = testCa({ name: "Example fleet CA" });
const server = ca.server();
const agent = ca.client("shop-1");
const other = ca.client("shop-elsewhere");
const certs = {
  ca: ca.cert,
  server: { cert: server.cert, key: server.key },
  agent: { cert: agent.cert, key: agent.key },
  other: { cert: other.cert, key: other.key },
  agentThumbprint: agent.thumbprint,
};
await Bun.write("certs.json", JSON.stringify(certs));
ca.cleanup();
console.log("Certificates in certs.json");
