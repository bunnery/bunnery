import { mountAuth } from "@bunnery/auth";
import { authorizeSecurityApi, roleRules } from "@bunnery/auth/authorize";
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { auth } from "./auth";

// Admins run support; security staff run the rules.
const rules = roleRules({ admin: ["*"], security: ["*"] });
const key = () => generateKeyPairSync("ed25519").privateKey;

const app = new BunHttpAdapter();
mountAuth(app, auth);

const api = createSecurityApi({
  basePath: "/security-api",
  store: memoryStore(),
  ...authorizeSecurityApi(auth, rules),
  // A risky change waits for a second person.
  approvals: "two-person",
  signing: { keyId: "bundles", privateKey: key() },
  audit: {
    signing: { keyId: "audit", privateKey: key() },
    allowNoExternalCheckpoints: true,
  },
  bans: { apiKeys: false, users: false },
});
app.use(api.basePath, api.router);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
