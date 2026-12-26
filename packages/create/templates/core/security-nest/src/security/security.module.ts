import { Module } from "@nestjs/common";
import { SecurityModule } from "@bunnery/nest/security";
import { LoginController } from "./security.controller";

/**
 * Puts @bunnery/security on the app, ahead of every route: a policy that
 * counts sign-in attempts per address, the security headers on every
 * answer, and the login route it protects.
 *
 * `internal: false` treats no address as the app's own, so a client on a
 * private network is limited like anyone else; the policy enforces from the
 * first request (no dry run).
 */
@Module({
  imports: [
    SecurityModule.forRoot({
      policy: {
        internal: false,
        limits: [
          { id: "login", limit: 5, window: "1m", routes: ["POST /login"] },
        ],
      },
    }),
  ],
  controllers: [LoginController],
})
export class AppSecurityModule {}
