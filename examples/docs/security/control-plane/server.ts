import { generateKeyPairSync } from "node:crypto";
import {
  createSecurityApi,
  fileCheckpointSink,
  secureAdmin,
} from "@kingsleyweb/bun-security/control";
import { sqliteStore } from "@kingsleyweb/bun-security/store";

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: sqliteStore({ path: "security.sqlite" }),
  // Who is calling. Your app's own sign-in goes here.
  authenticate: (req) =>
    req.request.headers.get("authorization") === "Bearer ada-token"
      ? { id: "ada", name: "Ada" }
      : null,
  owners: ["ada"],
  // For this guide only: publish without a second factor.
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    sinks: [fileCheckpointSink("checkpoints.jsonl")],
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

const admin = await secureAdmin({ port: 3000, api });

console.log(`Control plane on ${admin.url}`);
