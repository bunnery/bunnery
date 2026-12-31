import type { BunRequest } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { auth } from "./auth";

// Marks /sign-in/username as a login, and reads the
// username each attempt is for.
const signIn = authSignInProfiles(auth);

const security = createSecurity<BunRequest>({
  policy: {
    internal: false,
    countedRules: [
      {
        id: "wrong-passwords",
        event: "auth.failure",
        key: ["ip", "username"],
        threshold: 3,
        window: "15m",
        duration: "15m",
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
