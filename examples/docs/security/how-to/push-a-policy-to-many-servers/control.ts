import { generateKeyPairSync } from "node:crypto";
import {
  bundlePublicKey,
  createSecurityApi,
  secureAdmin,
} from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

// A new signing key. Keep real ones in your secret store.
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

const admin = await secureAdmin({ port: 4000, api });

// The key each server checks a signed policy with.
await Bun.write("bundle-key.pem", bundlePublicKey(bundleKey));

console.log(`Control plane on ${admin.url}`);
