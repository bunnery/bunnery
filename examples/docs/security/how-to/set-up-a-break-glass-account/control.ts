import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi, secureAdmin } from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";

const newKey = () => generateKeyPairSync("ed25519").privateKey;
const env = Bun.env;

const api = createSecurityApi({
  store: sqliteStore({ path: "security.sqlite" }),
  // Your sign-in provider, down today: nobody gets in.
  authenticate: () => null,
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  // The emergency account.
  breakGlass: {
    passwordHash: env.BREAK_GLASS_PASSWORD_HASH ?? "",
    totpSecret: env.BREAK_GLASS_TOTP_SECRET ?? "",
  },
  // Send these to your pager. Here, the terminal.
  onAlert: (alert) => console.log(`ALERT ${alert.kind}`),
});

const admin = await secureAdmin({ port: 3000, api });
console.log(`Control plane on ${admin.url}`);
