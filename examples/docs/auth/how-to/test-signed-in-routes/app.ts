import type { AuthRequest } from "@kingsleyweb/bun-auth";
import type { BunResponse } from "@kingsleyweb/bun-common";
import type { Auth } from "./auth";
import { mountAuth, requireSession } from "@kingsleyweb/bun-auth";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";

// The app, without starting it.
export function createApp(auth: Auth) {
  const app = new BunHttpAdapter();
  mountAuth(app, auth);
  app.get(
    "/me",
    requireSession(auth),
    (req: AuthRequest<Auth>, res: BunResponse) => {
      res.json({ email: req.user?.email });
    },
  );
  return app;
}
