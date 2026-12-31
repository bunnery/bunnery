import type { BunRequest, BunRouter } from "@bunnery/common";
import type { OnModuleInit } from "@nestjs/common";
import type { Auth } from "../auth/auth.interface";
import type { SignInRedirect } from "./admin.interface";
import { createLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import type { HttpAdapterHost } from "@nestjs/core";
import type { AppAuthService } from "../auth/auth.service";
import { env } from "../env";

/** Where the admin pages are: the sign-in pages, and each console over its API. */
export const ADMIN_PATHS = {
  signIn: "/auth",
  security: "/admin/security",
  securityApi: "/admin/security-api",
  jobs: "/admin/jobs",
  jobsApi: "/admin/jobs-api",
} as const;

/**
 * Serves the sign-in pages (sign up, sign in, forgot password) over the
 * app's better-auth, at `/auth`, on `router`. A sign-in with no page to go
 * back to lands on `afterSignIn`. Returns where the consoles send a browser
 * that is not signed in.
 */
export function installSignIn(
  router: BunRouter,
  auth: Auth,
  afterSignIn: string,
): SignInRedirect {
  const pages = authUi({
    auth,
    basePath: ADMIN_PATHS.signIn,
    afterSignIn,
    logger: createLogger({ level: env.LOG_LEVEL, name: "sign-in" }),
  });
  router.use(pages.basePath, pages.router);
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

/**
 * The sign-in pages, put on the app's router as it starts (after the
 * security module, which runs ahead of them); the consoles send a browser
 * that is not signed in to them ({@link AdminService.signIn}).
 * `AdminModule.forRoot()` makes it.
 */
export class AdminService implements OnModuleInit {
  #signIn: SignInRedirect | undefined;

  constructor(
    private readonly auth: AppAuthService,
    private readonly host: HttpAdapterHost,
    private readonly afterSignIn: string,
  ) {}

  /** Where the consoles send a browser that is not signed in; known once the app has started. */
  get signIn(): SignInRedirect {
    if (this.#signIn === undefined)
      throw new Error("the sign-in pages are mounted as the app starts");
    return this.#signIn;
  }

  /** Mounts the sign-in pages. AdminModule is global, so this runs before the consoles' modules read {@link signIn}. */
  onModuleInit(): void {
    this.#signIn = installSignIn(
      this.host.httpAdapter.getInstance<BunRouter>(),
      this.auth.auth,
      this.afterSignIn,
    );
  }
}
