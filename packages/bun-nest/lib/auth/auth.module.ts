/**
 * `AuthModule`: better-auth on a Nest application (bun-auth plan §6).
 */
import type {
  DynamicModule,
  FactoryProvider,
  OnModuleInit,
} from "@nestjs/common";
import type { AuthInstance } from "@kingsleyweb/bun-auth";
import type {
  AuthModuleAsyncOptions,
  AuthModuleOptions,
} from "./auth.interface";
import { ConfigError } from "@kingsleyweb/bun-common";
import { Inject, Module, Scope } from "@nestjs/common";
import { HttpAdapterHost, ModuleRef, Reflector } from "@nestjs/core";
import { AUTH } from "./auth.constants";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";

/**
 * The module's providers around the one that builds `AuthService`, which
 * Nest builds with the application: what it mounts then runs ahead of Nest's
 * body parsers, middleware and routes.
 */
function moduleOf(
  service: Pick<FactoryProvider<AuthService>, "inject" | "useFactory">,
  global: boolean,
  imports: DynamicModule["imports"] = [],
): DynamicModule {
  return {
    module: AuthModule,
    global,
    imports,
    providers: [
      { provide: AuthService, ...service },
      {
        provide: AUTH,
        useFactory: (built: AuthService) => built.auth,
        inject: [AuthService],
      },
      {
        provide: AuthGuard,
        useFactory: (built: AuthService, reflector: Reflector) =>
          new AuthGuard(built, reflector),
        inject: [AuthService, Reflector],
      },
    ],
    exports: [AUTH, AuthService, AuthGuard],
  };
}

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
 * `forRootAsync()` builds the instance from the application's own providers.
 *
 * @throws ConfigError (bun-common's), while the application is created, when
 * `auth` is not a better-auth instance, an option is invalid, or the
 * application is not served by `BunHttpAdapter`.
 */
@Module({})
export class AuthModule implements OnModuleInit {
  constructor(
    /** The way to `AuthService`, for the scope check. */
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Refuses a `forRootAsync()` that injects a request-scoped provider: Nest
   * would build the instance on a request, and so never mount better-auth.
   */
  onModuleInit(): void {
    if (this.moduleRef.introspect(AuthService).scope === Scope.REQUEST) {
      throw new ConfigError(
        "AuthModule.forRootAsync(): inject lists a request-scoped provider (or one that depends on one), so better-auth cannot be mounted while the application starts; inject singletons",
      );
    }
  }

  /** The module over the app's `betterAuth()` instance and bun-auth's mount options. */
  static forRoot<A extends AuthInstance>(
    options: AuthModuleOptions<A>,
  ): DynamicModule {
    return moduleOf(
      {
        useFactory: (host: HttpAdapterHost) =>
          new AuthService(options, host.httpAdapter),
        inject: [HttpAdapterHost],
      },
      options.global !== false,
    );
  }

  /**
   * The module with the instance built by a factory, with injection, while
   * Nest builds the application: one instance per application, from that
   * application's own providers, which Nest's shutdown closes as usual.
   *
   * @example
   * ```ts
   * AuthModule.forRootAsync({
   *   imports: [DatabaseModule],
   *   inject: [Database],
   *   useFactory: (database: Database) => ({ auth: createAuth(database.pool) }),
   * })
   * ```
   */
  static forRootAsync(options: AuthModuleAsyncOptions): DynamicModule {
    const build = options.useFactory as (
      ...args: unknown[]
    ) => ReturnType<AuthModuleAsyncOptions["useFactory"]>;
    return moduleOf(
      {
        useFactory: async (host: HttpAdapterHost, ...args: unknown[]) =>
          new AuthService(
            await build(...args),
            host.httpAdapter,
            "AuthModule.forRootAsync()",
          ),
        inject: [HttpAdapterHost, ...(options.inject ?? [])],
      },
      options.global !== false,
      options.imports,
    );
  }
}
