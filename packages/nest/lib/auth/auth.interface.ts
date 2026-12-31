/**
 * The types of `@bunnery/nest/auth`.
 */
import type { AuthInstance, BunAuthOptions } from "@bunnery/auth";
import type { BunRequest, RouterHandler } from "@bunnery/common";
import type {
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
} from "@nestjs/common";

/**
 * The options of `AuthModule.forRoot()`: the app's own `betterAuth()`
 * instance, whether the module is global, whether better-auth's routes take
 * encrypted requests, and @bunnery/auth's mount options (`basePath`,
 * `clientIpHeader`, `warn`, `logger`, `before`), which reach `mountAuth` as
 * they are.
 */
export interface AuthModuleOptions<
  A extends AuthInstance = AuthInstance,
> extends BunAuthOptions {
  /** The app's `betterAuth({...})` instance, mounted and provided as `AUTH`. */
  readonly auth: A;
  /**
   * Handlers that run on better-auth's base path ahead of better-auth, in
   * their order (@bunnery/auth's `mountAuth` `before`), such as
   * `encryptedRoute()` with a decryptor `forRootAsync()` injected
   * (`DECRYPTOR`). They run after the module's WebSocket handshake lookup,
   * which needs no body, and before {@link encrypted}'s. Default: none.
   */
  readonly before?: readonly RouterHandler[];
  /**
   * better-auth's routes (sign-in, passwords, two-factor, …) take encrypted
   * requests and encrypt their replies, with the decryptor of the
   * application's `EncryptionModule`: `true` for that module's defaults, or
   * the options of `@Encrypted()` for a route over them. It runs after
   * {@link before}'s handlers. The application must import an
   * `EncryptionModule` this module can reach (a global one, or one in
   * `forRootAsync()`'s `imports`); without one it does not start. Default:
   * off.
   */
  readonly encrypted?:
    | true
    | {
        /** Whether a plain request is refused (`415`), as `encryptedRoute()`'s `required`. Default: the module's. */
        readonly required?: boolean;
        /** The path the client called, behind a proxy that changes it, as `encryptedRoute()`'s `path`. Default: the module's. */
        readonly path?: (req: BunRequest) => string;
        /** The most bytes an opened body may have, as `encryptedRoute()`'s `maxBytes`. Default: the module's. */
        readonly maxBytes?: number;
        /**
         * Refuse a copy of a request (`409`) and one too old to tell: where
         * the ids seen are kept (`memoryReplayStore()` or
         * `replayStore(cache)`) and for how long, as `encryptedRoute()`'s
         * `replay`. `false` turns off the module's. Default: the module's.
         */
        readonly replay?:
          | {
              /** Where the ids seen are kept. */
              readonly store: {
                /** Keeps an id for `ttlMs` milliseconds; `true` when it was not there yet. */
                readonly claim: (
                  id: string,
                  ttlMs: number,
                ) => boolean | Promise<boolean>;
              };
              /** How long after it was encrypted a request is accepted, in milliseconds. Default: 300,000. */
              readonly windowMs?: number;
            }
          | false;
      };
  /**
   * How `AuthGuard` refuses an HTTP request without a session (`401`) or
   * without a role `@RequireRoles()` asks for (`403`):
   *
   * - `"nest"`: Nest's own body, `{ message, error, statusCode }` as
   *   `application/json` (`UnauthorizedException`, `ForbiddenException`);
   * - `"problem"`: the Problem Details body @bunnery/auth's
   *   `requireSession()` answers, as `application/problem+json` with
   *   `Cache-Control: no-store`, such as
   *   `{ type: "urn:bun-auth:error:UNAUTHORIZED", title: "Unauthorized", status: 401, code: "UNAUTHORIZED", detail: "A session is required." }`,
   *   so a Nest app and a @bunnery/common one answer alike.
   *
   * Either way the guard throws an `UnauthorizedException` or a
   * `ForbiddenException`, so exception filters still catch it; with
   * `"problem"` its `getResponse()` is that body, and Nest's default filter
   * sends it. A gateway's refusal (`WsException`) is the same for both.
   * Default `"nest"`.
   */
  readonly refusals?: "nest" | "problem";
  /**
   * Whether the module is global (Nest's `DynamicModule.global`), so `AUTH`,
   * `AuthGuard` and `@InjectAuth()` resolve in every module without
   * importing it. Default `true`.
   */
  readonly global?: boolean;
}

/**
 * `AuthModule.forRootAsync()`'s options: a factory for what `forRoot()`
 * takes, with injection, so the `betterAuth()` instance can be built from
 * the application's own providers (its database pool, its configuration).
 */
export interface AuthModuleAsyncOptions extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** Whether the module is global, as in {@link AuthModuleOptions}. Default `true`. */
  readonly global?: boolean;
  /** Providers injected into {@link useFactory}: singletons, as better-auth is mounted once. */
  readonly inject?: (InjectionToken | OptionalFactoryDependency)[];
  /**
   * Builds the instance and @bunnery/auth's mount options with whatever
   * {@link inject} resolved, once per application, while Nest builds it.
   */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | Omit<AuthModuleOptions, "global" | "encrypted">
    | Promise<Omit<AuthModuleOptions, "global" | "encrypted">>;
  /**
   * Whether better-auth's routes take encrypted requests, as in
   * {@link AuthModuleOptions.encrypted}. Given here and not by the factory,
   * because it decides what the module injects. Default: off.
   */
  readonly encrypted?: AuthModuleOptions["encrypted"];
}

/**
 * What `AuthModule`'s `encrypted` option needs of the application's
 * `EncryptionModule`: its service, by shape, which `AuthModule` injects by its
 * registered token. Importing the service would load `@bunnery/encryption`,
 * which this entry needs only when `encrypted` is set. Not exported from the
 * entry.
 */
export interface RouteEncryption {
  /** `encryptedRoute()` with `options` over the module's defaults; `where` names it in an error. */
  readonly routeFor: (options: object, where: string) => RouterHandler;
}
