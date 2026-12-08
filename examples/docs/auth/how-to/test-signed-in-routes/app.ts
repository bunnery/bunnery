import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import type { Auth } from "./auth";
import { mountAuth, requireSession } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";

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
