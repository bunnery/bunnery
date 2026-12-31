import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi, secureAdmin } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  // For this guide only: kept in memory, and every
  // caller is the admin Ada. Your sign-in replaces it.
  store: memoryStore(),
  authenticate: () => ({ id: "ada", name: "Ada" }),
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
  alerts: { uiUrl: "http://localhost:4000/security/" },
});

const admin = await secureAdmin({ port: 4000, api });

console.log(`Control plane on ${admin.url}`);
