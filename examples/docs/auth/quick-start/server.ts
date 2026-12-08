import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

const app = new BunHttpAdapter();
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
