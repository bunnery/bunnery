import type { AuthRequest } from "@kingsleyweb/bun-auth";
import type { BunResponse } from "@kingsleyweb/bun-common";
import { mountAuth, requireSession } from "@kingsleyweb/bun-auth";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { auth } from "./auth";

const app = new BunHttpAdapter();
mountAuth(app, auth);

app.get(
  "/admin",
  requireSession(auth, { roles: ["admin"] }),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    const { name, role } = req.user!;
    res.send(`Hello, ${name}. Your role: ${role}`);
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
