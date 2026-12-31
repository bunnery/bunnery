import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

// Keys made at each start, for this guide. Keep real ones
// in your secret store.
const key = () => generateKeyPairSync("ed25519").privateKey;

export const api = createSecurityApi({
  store: memoryStore(),
  // Who is calling. Your app's own sign-in goes here.
  authenticate: (req) =>
    req.get("authorization") === "Bearer ada-token"
      ? { id: "ada", name: "Ada" }
      : null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: key() },
  audit: {
    signing: { keyId: "audit-1", privateKey: key() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
  logger: () => {},
});
