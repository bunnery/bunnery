import type { BunRouter } from "@bunnery/common";
import type { OnModuleInit } from "@nestjs/common";
import type { AuthSignInProfiles } from "@bunnery/auth/security";
import { authSignInProfiles } from "@bunnery/auth/security";
import { securityProfile } from "@bunnery/security/http";
import { Inject, Injectable } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { AppAuthService, AUTH_PATH } from "../auth/auth.service";

/**
 * better-auth's sign-in routes under @bunnery/security's route profiles:
 * `profiles.identify` reads the address each attempt signs in as, and the
 * markers registered here put the `login` profile on those routes, so the
 * `login` limit and the login defences count them.
 */
@Injectable()
export class SignInProfilesService implements OnModuleInit {
  /** The profiles of better-auth's sign-in routes, and the attempted username's reader. */
  readonly profiles: AuthSignInProfiles;

  constructor(
    @Inject(AppAuthService) auth: AppAuthService,
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
  ) {
    this.profiles = authSignInProfiles(auth.auth, { basePath: AUTH_PATH });
  }

  /**
   * Registers the markers on the app's router. `use(profiles.router)` is the
   * documented way, but it puts them in the API's documents and the typed
   * client as well (https://github.com/bunnery/bunnery/issues/1431), so the
   * same markers are registered here, hidden. They hold the profile and hand
   * on to better-auth.
   */
  onModuleInit(): void {
    const router = this.host.httpAdapter.getInstance<BunRouter>();
    for (const [route, profile] of this.profiles.routes) {
      router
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
}
