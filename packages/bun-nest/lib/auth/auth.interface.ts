/**
 * The types of `@kingsleyweb/bun-nest/auth`.
 */
import type { AuthInstance, BunAuthOptions } from "@kingsleyweb/bun-auth";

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
