import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: memoryStore(),
  // Stands in for your sign-in: the operator's id in a header.
  // Never do this in production.
  authenticate: (req) => {
    const id = req.request.headers.get("x-operator");
    return id === null ? null : { id, name: id };
  },
  owners: ["ops-lead"],
  allowWithoutStepUp: true,
  // The emergency account, from the .env that setup.ts wrote.
  breakGlass: {
    passwordHash: Bun.env.BREAK_GLASS_PASSWORD_HASH ?? "",
    totpSecret: Bun.env.BREAK_GLASS_TOTP_SECRET ?? "",
  },
  onAlert: (alert) => console.log(`ALERT ${alert.kind}`),
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
console.log(`Control plane on http://localhost:3000${api.basePath}`);
