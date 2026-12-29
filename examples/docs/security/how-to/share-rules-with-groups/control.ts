import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi, secureAdmin } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  // For this guide only: everything is kept in memory.
  store: memoryStore(),
  // Who is calling. Your app's own sign-in goes here.
  authenticate: (req) =>
    req.get("authorization") === "Bearer ada-token"
      ? { id: "ada", name: "Ada" }
      : null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
});

const admin = await secureAdmin({ port: 4000, api });
console.log(`Control plane on ${admin.url}`);
