import type { BunHttpAdapter } from "@bunnery/common";
import { validate } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity, securityProfile } from "@bunnery/security/http";
import { z } from "zod";
import { Invalid, Problem } from "./schemas";

/** What `POST /login` takes. */
const Login = z.object({
  email: z.email(),
  password: z.string().min(1).max(1024),
});

/**
 * Puts @bunnery/security on the app, ahead of every route: a policy that
 * counts sign-in attempts per address, the security headers on every
 * answer, and the login route it protects.
 *
 * `internal: false` treats no address as the app's own, so a client on a
 * private network is limited like anyone else; the policy enforces from the
 * first request (no dry run).
 */
export async function installAppSecurity(app: BunHttpAdapter): Promise<void> {
  const security = createSecurity({
    policy: {
      internal: false,
      limits: [
        { id: "login", limit: 5, window: "1m", routes: ["POST /login"] },
      ],
    },
  });
  await installSecurity(app, security);

  app.post(
    "/login",
    securityProfile("login"),
    validate(
      { body: Login },
      { onFailure: "respond", responses: { 400: Invalid, 401: Problem } },
    ),
    (_req, res) => {
      // A stub: `bun create bunnery --with auth` makes an app with real sign-in.
      res.status(401).json({ error: "Sign-in is not set up yet." });
    },
  );
}
