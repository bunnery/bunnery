import type { AuthRequest } from "@kingsleyweb/bun-auth";
import type { BunResponse } from "@kingsleyweb/bun-common";
import { mountAuth, requireSession } from "@kingsleyweb/bun-auth";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { auth } from "./auth";

// The proxy runs on this computer, so trust it.
const app = new BunHttpAdapter(0, { trustProxy: "loopback" });
mountAuth(app, auth);

app.get(
  "/session",
  requireSession(auth),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.send(`Signed in from ${req.session?.ipAddress}`);
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
