import { mountAuth } from "@bunnery/auth";
import {
  authorizeSecurityApi,
  authorizeUi,
  roleRules,
} from "@bunnery/auth/authorize";
import { sessionStepUp } from "@bunnery/auth/security";
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi } from "@bunnery/ui/security";
import { auth } from "./auth";

// Who may use the dashboard: people with the admin role.
const rules = roleRules({ admin: ["*"] });

// Keys made at each start: fine to try it, not for real use.
const key = () => generateKeyPairSync("ed25519").privateKey;

const app = new BunHttpAdapter();
mountAuth(app, auth);

const api = createSecurityApi({
  basePath: "/security-api",
  store: memoryStore(),
  ...authorizeSecurityApi(auth, rules),
  stepUp: sessionStepUp(auth, {
    maxAge: "10m",
    challenge: "/sign-in",
  }),
  signing: { keyId: "bundles", privateKey: key() },
  audit: {
    signing: { keyId: "audit", privateKey: key() },
    allowNoExternalCheckpoints: true,
  },
  bans: { apiKeys: false, users: false },
});
app.use(api.basePath, api.router);

const ui = securityUi({
  api,
  basePath: "/security",
  authorize: authorizeUi(auth, rules),
});
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
