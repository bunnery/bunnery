import { mountAuth } from "@bunnery/auth";
import {
  authorizeSecurityApi,
  authorizeUi,
  roleRules,
} from "@bunnery/auth/authorize";
import { sessionStepUp, stepUpHandler } from "@bunnery/auth/security";
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityStepUpUrl, securityUi } from "@bunnery/ui/security";
import { auth } from "./auth";

const rules = roleRules({ admin: ["*"] });
const key = () => generateKeyPairSync("ed25519").privateKey;

const app = new BunHttpAdapter();
mountAuth(app, auth);

// The routes the step-up popup calls: password, then code.
const stepUp = stepUpHandler(auth);
app.use(stepUp.basePath, stepUp.router);

const api = createSecurityApi({
  basePath: "/security-api",
  store: memoryStore(),
  ...authorizeSecurityApi(auth, rules),
  stepUp: sessionStepUp(auth, {
    maxAge: "10m",
    // A password and an authenticator code, both.
    factors: [["password", "totp"]],
    challenge: securityStepUpUrl("/security"),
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
  stepUp: { endpoint: stepUp.basePath },
});
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
