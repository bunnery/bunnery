/**
 * The types of `@kingsleyweb/bun-nest/auth`.
 */
import type { AuthInstance, BunAuthOptions } from "@kingsleyweb/bun-auth";
import type {
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
} from "@nestjs/common";

/**
 * The options of `AuthModule.forRoot()`: the app's own `betterAuth()`
 * instance, whether the module is global, and bun-auth's mount options
 * (`basePath`, `clientIpHeader`, `warn`, `logger`), which reach `mountAuth`
 * as they are.
 */
export interface AuthModuleOptions<
  A extends AuthInstance = AuthInstance,
> extends BunAuthOptions {
  /** The app's `betterAuth({...})` instance, mounted and provided as `AUTH`. */
  readonly auth: A;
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
   * Builds the instance and bun-auth's mount options with whatever
   * {@link inject} resolved, once per application, while Nest builds it.
   */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | Omit<AuthModuleOptions, "global">
    | Promise<Omit<AuthModuleOptions, "global">>;
}
