/**
 * `AuthModule`: better-auth on a Nest application (bun-auth plan §6).
 */
import type { DynamicModule } from "@nestjs/common";
import type { AuthInstance } from "@kingsleyweb/bun-auth";
import type { AuthModuleOptions } from "./auth.interface";
import { Module } from "@nestjs/common";
import { HttpAdapterHost, Reflector } from "@nestjs/core";
import { AUTH } from "./auth.constants";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";

/**
 * better-auth on a Nest application served by bun-nest's `BunHttpAdapter`:
 * the app's own `betterAuth()` instance mounted on its base path with
 * bun-auth's `mountAuth` (ahead of Nest's body parsers, middleware and
 * routes, with the body and the client's address handed over intact), the
 * instance provided as `AUTH` (`@InjectAuth()`), and `AuthGuard` for routes
 * and gateways that need a session. A WebSocket handshake's session is
 * looked up as the client connects. The module never changes the instance's
 * configuration. Global unless `global: false`.
 *
 * @example
 * ```ts
 * export const auth = betterAuth({ database, emailAndPassword: { enabled: true }, onAPIError: { throw: true } });
 *
 * @Module({
 *   imports: [AuthModule.forRoot({ auth })],
 *   providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
 * })
 * export class AppModule {}
 * ```
 *
 * @throws ConfigError (bun-common's), while the application is created, when
 * `auth` is not a better-auth instance, an option is invalid, or the
 * application is not served by `BunHttpAdapter`.
 */
@Module({})
export class AuthModule {
  /** The module over the app's `betterAuth()` instance and bun-auth's mount options. */
  static forRoot<A extends AuthInstance>(
    options: AuthModuleOptions<A>,
  ): DynamicModule {
    return {
      module: AuthModule,
      global: options.global !== false,
      providers: [
        {
          // Built while Nest builds the application: what it mounts then
          // runs ahead of Nest's body parsers, middleware and routes.
          provide: AuthService,
          useFactory: (host: HttpAdapterHost) =>
            new AuthService(options, host.httpAdapter),
          inject: [HttpAdapterHost],
        },
        {
          provide: AUTH,
          useFactory: (service: AuthService) => service.auth,
          inject: [AuthService],
        },
        {
          provide: AuthGuard,
          useFactory: (service: AuthService, reflector: Reflector) =>
            new AuthGuard(service, reflector),
          inject: [AuthService, Reflector],
        },
      ],
      exports: [AUTH, AuthService, AuthGuard],
    };
  }
}
