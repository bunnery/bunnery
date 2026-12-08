import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

const app = new BunHttpAdapter();
mountAuth(app, auth);

// Open to everyone.
app.get("/", (_req, res) => res.send("Welcome!"));

// Signed-in people only.
app.get(
  "/account",
  requireSession(auth),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.send(`Your account: ${req.user?.email}`);
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
