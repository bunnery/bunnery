import type { BunHttpAdapter, BunRequest } from "@bunnery/common";
import type { Auth } from "./auth";
import { authUi } from "@bunnery/ui/auth";
import { createLogger } from "@bunnery/common";
import { env } from "./env";

/** Where the admin pages are: the sign-in pages, and each console over its API. */
export const ADMIN_PATHS = {
  signIn: "/auth",
  security: "/admin/security",
  securityApi: "/admin/security-api",
  jobs: "/admin/jobs",
  jobsApi: "/admin/jobs-api",
} as const;

/** Where a console sends a browser that is not signed in: the sign-in page, which comes back after. */
export interface SignInRedirect {
  /** The sign-in page's path. */
  readonly redirectTo: string;
  /** The query parameter carrying the page to come back to. */
  readonly returnParam: string;
}

/**
 * Serves the sign-in pages (sign up, sign in, forgot password) over the
 * app's better-auth, at `/auth`. A sign-in with no page to go back to lands
 * on `afterSignIn`. Returns where the consoles send a browser that is not
 * signed in.
 */
export function installSignIn(
  app: BunHttpAdapter,
  auth: Auth,
  afterSignIn: string,
): SignInRedirect {
  const pages = authUi({
    auth,
    basePath: ADMIN_PATHS.signIn,
    afterSignIn,
    logger: createLogger({ level: env.LOG_LEVEL, name: "sign-in" }),
  });
  app.use(pages.basePath, pages.router);
  return pages.unauthorized;
}

/**
 * Whether the request is an operator's: signed in as one of the users
 * `SECURITY_OWNERS` names. `"signed-out"` without a session, so the caller
 * can answer 401 rather than 403.
 */
export async function operatorOf(
  auth: Auth,
  req: BunRequest,
): Promise<"operator" | "other" | "signed-out"> {
  const session = await auth.api.getSession({ headers: req.request.headers });
  if (session === null) return "signed-out";
  return (env.SECURITY_OWNERS ?? []).includes(session.user.id)
    ? "operator"
    : "other";
}
