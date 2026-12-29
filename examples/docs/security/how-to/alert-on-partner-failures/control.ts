import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi, secureAdmin } from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";

const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: sqliteStore({ path: "security.sqlite" }),
  // For this guide only, every caller is the admin Ada.
  // Your sign-in replaces it.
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
  // Checked every second here; every minute by default.
  alerts: { evaluateIntervalMs: 1000 },
});

const admin = await secureAdmin({ port: 4000, api });
console.log(`Control plane on ${admin.url}`);
