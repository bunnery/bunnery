import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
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
