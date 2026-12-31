import { generateKeyPairSync } from "node:crypto";
import {
  createSecurityApi,
  fileCheckpointSink,
} from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";

// A signing key, made on the first run and kept in a file.
// Keep real ones in your secret store.
async function signingKey(path: string) {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    const pair = generateKeyPairSync("ed25519");
    const pem = { type: "pkcs8", format: "pem" } as const;
    await Bun.write(path, pair.privateKey.export(pem));
  }
  return await file.text();
}
const bundleKey = await signingKey("bundle-key.pem");
const auditKey = await signingKey("audit-key.pem");

export const api = createSecurityApi({
  store: sqliteStore({ path: "security.sqlite" }),
  // Who is calling. Your app's own sign-in goes here.
  authenticate: (req) =>
    req.get("authorization") === "Bearer ada-token"
      ? { id: "ada", name: "Ada" }
      : null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: bundleKey },
  audit: {
    signing: { keyId: "audit-1", privateKey: auditKey },
    // A copy of each signed checkpoint, outside the store.
    sinks: [fileCheckpointSink("checkpoints.jsonl")],
    // Signs the chain's head every two entries, for this
    // guide. Leave the default of 1,000 in your app.
    checkpointEvery: 2,
  },
  // A broken chain is an alert, beside your channels.
  onAlert: (alert) => console.log(`Alert: ${alert.kind}`),
  logger: () => {},
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
});
