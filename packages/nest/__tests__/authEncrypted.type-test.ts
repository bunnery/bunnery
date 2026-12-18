/**
 * `AuthModule`'s `encrypted` options are written out in `./auth`'s types,
 * which must not import `@bunnery/encryption` (an optional peer that entry
 * does not need otherwise). This keeps them in step with what `@Encrypted()`
 * takes on a route: the same keys, assignable both ways. Checked by
 * `bun run check`.
 */
import type { AuthModuleAsyncOptions, AuthModuleOptions } from "../lib/auth";
import type {
  EncryptedOptions,
  EncryptionModuleOptions,
} from "../lib/encryption";

/** `encrypted`'s options object. */
type Inline = Exclude<NonNullable<AuthModuleOptions["encrypted"]>, true>;
/** What `@Encrypted()` takes on a route. */
type OnRoute = Omit<EncryptedOptions, "socketPath">;

/** `true` when `A` and `B` are each assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export const sameKeys: Same<keyof Inline, keyof OnRoute> = true;
export const intoRoute: OnRoute = {} as Inline;
export const fromRoute: Inline = {} as Required<OnRoute>;
export const asyncSame: Same<
  AuthModuleAsyncOptions["encrypted"],
  AuthModuleOptions["encrypted"]
> = true;

/**
 * Neither `@Encrypted()` nor `EncryptionModule` takes `encryptedRoute()`'s
 * `logger`: what it logs goes to Nest's logger, the application's.
 */
export const noLoggerOnRoute: "logger" extends keyof EncryptedOptions
  ? false
  : true = true;
export const noLoggerOnModule: "logger" extends keyof EncryptionModuleOptions
  ? false
  : true = true;
