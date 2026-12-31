import type { BunHttpAdapter, BunRequest } from "@bunnery/common";
import type { Auth } from "./auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { createSecurity } from "@bunnery/security";
import { installSecurity, securityProfile } from "@bunnery/security/http";
import { AUTH_PATH } from "./auth";

/**
 * Puts @bunnery/security on the app, ahead of every route: a policy that
 * counts better-auth's sign-in attempts per address, its login defences
 * (per attempted e-mail address, device cookies, credential stuffing), and
 * the security headers on every answer.
 *
 * `authSignInProfiles()` marks better-auth's sign-in routes with the
 * `login` profile and reads the address each attempt signs in as, so the
 * `login` limit and the defences count them. `internal: false` treats no
 * address as the app's own, so a client on a private network is limited like
 * anyone else; the policy enforces from the first request (no dry run).
 */
export async function installAppSecurity(
  app: BunHttpAdapter,
  auth: Auth,
): Promise<void> {
  const signIn = authSignInProfiles(auth, { basePath: AUTH_PATH });
  const security = createSecurity<BunRequest>({
    policy: {
      internal: false,
      limits: [{ id: "login", limit: 5, window: "1m", profile: "login" }],
    },
    identify: async (req) => ({ ...(await signIn.identify(req)) }),
  });
  await installSecurity(app, security);
  // `app.use(signIn.router)` is the documented way to mark the routes, but it
  // puts them in the API's documents and the typed client as well
  // (https://github.com/bunnery/bunnery/issues/1431), so the same markers are
  // registered here, hidden. They hold the profile and hand on to better-auth.
  for (const [route, profile] of signIn.routes) {
    app
      .post(
        route.slice("POST ".length),
        securityProfile(profile),
        (_req, _res, next) => {
          next();
        },
      )
      .describe({ hidden: true });
  }
}
