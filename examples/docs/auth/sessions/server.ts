import type { AuthRequest } from "@kingsleyweb/bun-auth";
import type { BunResponse } from "@kingsleyweb/bun-common";
import {
  getAuthSession,
  mountAuth,
  sessionMiddleware,
} from "@kingsleyweb/bun-auth";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { auth } from "./auth";

type Request = AuthRequest<typeof auth>;

const app = new BunHttpAdapter();
mountAuth(app, auth);
app.use(sessionMiddleware(auth));

app.get("/", (req: Request, res: BunResponse) => {
  res.send(`Hello, ${req.user?.name ?? "stranger"}!`);
});

app.get("/session", (req: Request, res: BunResponse) => {
  const found = getAuthSession<typeof auth>(req);
  if (!found) return res.send("No session");
  const { session, user } = found;
  const days = (session.expiresAt.getTime() - Date.now()) / 864e5;
  res.send(`${user.email}, for ${Math.round(days)} more days`);
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
