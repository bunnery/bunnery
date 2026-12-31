import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi } from "@bunnery/ui/security";

const passwordHash = Bun.env.BREAK_GLASS_PASSWORD_HASH;
const totpSecret = Bun.env.BREAK_GLASS_TOTP_SECRET;
if (!passwordHash || !totpSecret) {
  throw new Error("Run keys.ts first: it writes the account's two settings");
}

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  // Your normal sign-in. Here it is down: nobody gets in through it.
  authenticate: () => null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  // The one local account, for when your sign-in is down.
  breakGlass: { passwordHash, totpSecret },
  // A break-glass sign-in is critical: page someone.
  onAlert: (alert) => {
    console.log(`ALERT ${alert.severity} ${alert.kind}: ${alert.message}`);
  },
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

// The dashboard offers the break-glass form, since the API has the account.
const ui = securityUi({ api, basePath: "/admin/security" });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/security");
