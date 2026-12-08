import type { BunRequest } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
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
