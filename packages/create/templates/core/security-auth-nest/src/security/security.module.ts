import type { BunRequest } from "@bunnery/common";
import { Global, Module } from "@nestjs/common";
import { SecurityModule } from "@bunnery/nest/security";
import { SignInProfilesService } from "./security.service";

/** better-auth's sign-in routes, marked for the security policy. */
@Global()
@Module({
  providers: [SignInProfilesService],
  exports: [SignInProfilesService],
})
export class SignInProfilesModule {}

/**
 * Puts @bunnery/security on the app, ahead of every route: a policy that
 * counts better-auth's sign-in attempts per address, its login defences
 * (per attempted e-mail address, device cookies, credential stuffing), and
 * the security headers on every answer.
 *
 * `internal: false` treats no address as the app's own, so a client on a
 * private network is limited like anyone else; the policy enforces from the
 * first request (no dry run).
 */
@Module({
  imports: [
    SignInProfilesModule,
    SecurityModule.forRootAsync({
      imports: [SignInProfilesModule],
      inject: [SignInProfilesService],
      useFactory: (signIn: SignInProfilesService) => ({
        policy: {
          internal: false,
          limits: [{ id: "login", limit: 5, window: "1m", profile: "login" }],
        },
        identify: async (req: BunRequest) => ({
          ...(await signIn.profiles.identify(req)),
        }),
      }),
    }),
  ],
})
export class AppSecurityModule {}
