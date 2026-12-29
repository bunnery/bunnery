/**
 * `AuthModule`: better-auth on a Nest application.
 */
import type {
  DynamicModule,
  FactoryProvider,
  OnModuleInit,
} from "@nestjs/common";
import type { AuthInstance } from "@bunnery/auth";
import type { AbstractHttpAdapter } from "@nestjs/core";
import type { RouterHandler } from "@bunnery/common";
import type {
  AuthModuleAsyncOptions,
  AuthModuleOptions,
  RouteEncryption,
} from "./auth.interface";
import { ConfigError } from "@bunnery/common";
import { Inject, Module, Scope } from "@nestjs/common";
import { HttpAdapterHost, ModuleRef, Reflector } from "@nestjs/core";
import { SECURITY_ROUTE_STAGE } from "../security/security.constants";
import { AUTH } from "./auth.constants";
import { AuthGuard } from "./auth.guard";
import {
  AuthService,
  encryptionInject,
  SECURITY_ROUTE_STAGE_INJECT,
} from "./auth.service";

/**
 * The module's providers around the one that builds `AuthService`, which
 * Nest builds with the application: what it mounts then runs ahead of Nest's
 * body parsers, middleware and routes.
 */
function moduleOf(
  service: Pick<FactoryProvider<AuthService>, "inject" | "useFactory">,
  global: boolean,
  imports: DynamicModule["imports"] = [],
  built: FactoryProvider[] = [],
): DynamicModule {
  return {
    module: AuthModule,
    global,
    imports,
    providers: [
      ...built,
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
 * better-auth on a Nest application served by @bunnery/nest's `BunHttpAdapter`:
 * the app's own `betterAuth()` instance mounted on its base path with
 * @bunnery/auth's `mountAuth` (ahead of Nest's body parsers, middleware and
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
 * With `encrypted: true` (and the application's `EncryptionModule`),
 * better-auth's routes take encrypted requests and encrypt their replies;
 * `before` runs handlers of the app's own ahead of better-auth.
 *
 * With the application's `SecurityModule`, its route stage (`identify`, the
 * limits keyed on the caller or the route, the CSRF check) runs on
 * better-auth's routes too, after `before` and `encrypted` and ahead of
 * better-auth, since Nest's guards never run there.
 *
 * ```ts
 * AuthModule.forRoot({ auth, encrypted: { replay: { store: memoryReplayStore() } } })
 * ```
 *
 * @throws ConfigError (@bunnery/common's), while the application is created, when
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
   * Refuses an application whose adapter is not `BunHttpAdapter`, or that has
   * none: the adapter of a module `Test.createTestingModule()` compiled is
   * known only from `createNestApplication(adapter)`, so this is where that
   * check ends.
   */
  onModuleInit(): void {
    if (this.moduleRef.introspect(AuthService).scope === Scope.REQUEST) {
      throw new ConfigError(
        "AuthModule.forRootAsync(): inject lists a request-scoped provider (or one that depends on one), so better-auth cannot be mounted while the application starts; inject singletons",
      );
    }
    // A SecurityModule this module could not inject (one that is not
    // global): its route stage still runs on better-auth's routes.
    const service = this.moduleRef.get(AuthService);
    service.assertServed();
    if (service.hasRouteStage) return;
    let stage: RouterHandler | undefined;
    try {
      stage = this.moduleRef.get<RouterHandler>(SECURITY_ROUTE_STAGE, {
        strict: false,
      });
    } catch {
      // No SecurityModule in the application.
    }
    if (typeof stage === "function") service.useRouteStage(stage);
  }

  /** The module over the app's `betterAuth()` instance and @bunnery/auth's mount options. */
  static forRoot<A extends AuthInstance>(
    options: AuthModuleOptions<A>,
  ): DynamicModule {
    return moduleOf(
      {
        useFactory: (
          host: HttpAdapterHost<AbstractHttpAdapter>,
          routeStage: RouterHandler | undefined,
          encryption?: RouteEncryption,
        ) =>
          new AuthService(
            options,
            host,
            "AuthModule.forRoot()",
            encryption,
            routeStage,
          ),
        inject: [
          HttpAdapterHost,
          SECURITY_ROUTE_STAGE_INJECT,
          ...encryptionInject(options?.encrypted),
        ],
      },
      options?.global !== false,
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
    const where = "AuthModule.forRootAsync()";
    const { encrypted } = options;
    // The app's factory is a provider of its own, which Nest calls with what
    // `inject` resolved; `AuthService`'s provider injects its answer.
    const built = Symbol("AUTH_MODULE_BUILT");
    return moduleOf(
      {
        useFactory: (
          host: HttpAdapterHost<AbstractHttpAdapter>,
          routeStage: RouterHandler | undefined,
          made: Omit<AuthModuleOptions, "global" | "encrypted">,
          encryption?: RouteEncryption,
        ) => {
          if (
            typeof made === "object" &&
            made !== null &&
            "encrypted" in made &&
            made.encrypted !== undefined
          ) {
            throw new ConfigError(
              `${where}: give encrypted to forRootAsync() itself, not from its factory`,
            );
          }
          return new AuthService(
            encrypted === undefined ? made : { ...made, encrypted },
            host,
            where,
            encryption,
            routeStage,
          );
        },
        inject: [
          HttpAdapterHost,
          SECURITY_ROUTE_STAGE_INJECT,
          built,
          ...encryptionInject(encrypted),
        ],
      },
      options.global !== false,
      options.imports,
      [
        {
          provide: built,
          useFactory: options.useFactory,
          inject: [...(options.inject ?? [])],
        },
      ],
    );
  }
}
