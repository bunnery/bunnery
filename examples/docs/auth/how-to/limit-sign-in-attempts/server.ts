import type { BunRequest } from "@kingsleyweb/bun-common";
import { mountAuth } from "@kingsleyweb/bun-auth";
import { authSignInProfiles } from "@kingsleyweb/bun-auth/security";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { createSecurity } from "@kingsleyweb/bun-security";
import { installSecurity } from "@kingsleyweb/bun-security/http";
import { auth } from "./auth";

// Marks better-auth's sign-in routes as logins.
const signIn = authSignInProfiles(auth);

const security = createSecurity<BunRequest>({
  policy: {
    internal: false,
    limits: [
      {
        id: "sign-in",
        limit: 3,
        window: "1h",
        key: ["ip", "username"],
        profile: "login",
      },
    ],
  },
  identify: async (req) => await signIn.identify(req),
});

const app = new BunHttpAdapter();
await installSecurity(app, security);
app.use(signIn.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
