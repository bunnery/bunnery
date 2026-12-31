import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { serveMtls } from "@bunnery/common/mtls";
import { bundlePublicKey, createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { certs } from "./certs-file";

const newKey = () => generateKeyPairSync("ed25519").privateKey;
const bundleKey = newKey();

const api = createSecurityApi({
  // For this guide only: everything is kept in memory.
  store: memoryStore(),
  agents: { allowEphemeralStore: true },
  // Who is calling. Your app's own sign-in goes here.
  authenticate: (req) =>
    req.get("authorization") === "Bearer ada-token"
      ? { id: "ada", name: "Ada" }
      : null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: bundleKey },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);

// mTLS in front: each request's certificate reaches the
// routes. "request" asks for one without requiring it,
// so the agent's binding is what refuses a stranger.
const front = await serveMtls(app, {
  port: 4000,
  mode: "request",
  tls: {
    cert: certs.server.cert,
    key: certs.server.key,
    clientCa: certs.ca,
  },
});

await Bun.write("bundle-key.pem", bundlePublicKey(bundleKey));
console.log(`Control plane on port ${front.port}`);
