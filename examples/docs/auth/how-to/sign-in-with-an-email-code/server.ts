import type { AuthRequest } from "@bunnery/auth";
import type { BunRequest, BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { auth } from "./auth";

// Marks the route that sends a code with the otp profile.
const signIn = authSignInProfiles(auth);

const security = createSecurity<BunRequest>({
  policy: { internal: false },
  identify: async (req) => await signIn.identify(req),
});

const app = new BunHttpAdapter();
await installSecurity(app, security);
app.use(signIn.router);
mountAuth(app, auth);

app.get(
  "/me",
  requireSession(auth),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.json({ email: req.user?.email });
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
