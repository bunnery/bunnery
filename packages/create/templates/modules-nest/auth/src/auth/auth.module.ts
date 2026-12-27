import { Global, Module } from "@nestjs/common";
import { AuthModule } from "@bunnery/nest/auth";
import { MeController } from "./auth.controller";
import { AppAuthService, AUTH_PATH } from "./auth.service";

/** The app's better-auth instance, for AuthModule and the security policy. */
@Global()
@Module({ providers: [AppAuthService], exports: [AppAuthService] })
export class AuthInstanceModule {}

/** better-auth under `/api/auth` (@bunnery/nest's `AuthModule`), and `GET /me`. */
@Module({
  imports: [
    AuthInstanceModule,
    AuthModule.forRootAsync({
      imports: [AuthInstanceModule],
      inject: [AppAuthService],
      useFactory: (app: AppAuthService) => ({
        auth: app.auth,
        basePath: AUTH_PATH,
        // AuthGuard refuses a request without a session with @bunnery/auth's
        // Problem Details body (`code: "UNAUTHORIZED"`), as requireSession()
        // does on the common base, instead of Nest's own exception body.
        refusals: "problem",
      }),
    }),
  ],
  controllers: [MeController],
})
export class AppAuthModule {}
