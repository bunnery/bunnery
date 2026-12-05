import { mountAuth } from "@kingsleyweb/bun-auth";
import {
  authorizeSecurityApi,
  roleRules,
} from "@kingsleyweb/bun-auth/authorize";
import { authSessions, sessionStepUp } from "@kingsleyweb/bun-auth/security";
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { auth } from "./auth";

const app = new BunHttpAdapter();
mountAuth(app, auth);

// Keys made at each start: fine to try it, not for real use.
const key = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  basePath: "/security-api",
  store: memoryStore(),
  ...authorizeSecurityApi(auth, roleRules({ admin: ["*"] })),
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
  sessions: { ...authSessions(auth), maxIdle: "15m" },
});
app.use(api.basePath, api.router);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
